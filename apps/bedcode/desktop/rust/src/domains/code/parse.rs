//! Rust 符号提取（`syn`，语法树级，接受近似）
//!
//! 只回答「这份文件里有哪些可跳转的结构」，不做类型推导、不展开宏：
//! `impl` / `trait` / `fn` / `struct` / `enum` / `mod`。`impl` 与 `trait` 的成员
//! 方法归到父节点下（`depth + 1`、`parentIndex` 指向父符号），其余按源码顺序。
//!
//! 行号取的是**语法树里 token 的 span**，不是「数一数大括号」：后者遇到字符串、
//! 注释、宏里的花括号就会错，而 syn 已经把这份工作做完了（`proc-macro2` 打开
//! `span-locations` 后 span 带真实行列）。

use syn::spanned::Spanned;
use syn::{ImplItem, Item, TraitItem};

use super::model::{
    Symbol, KIND_ENUM, KIND_FN, KIND_IMPL, KIND_MOD, KIND_STRUCT, KIND_TRAIT, MAX_SYMBOLS,
};

/// 解析结果：解析失败与「成功但没符号」是两回事
pub enum ParseOutcome {
    Ok(Vec<Symbol>),
    /// 语法错误（`syn` 整份文件解析失败）
    Failed,
}

/// 把 Rust 源码解析成扁平符号数组（深度优先顺序：父符号后紧跟其成员）
pub fn parse_rust(source: &str) -> ParseOutcome {
    let Ok(file) = syn::parse_file(source) else {
        return ParseOutcome::Failed;
    };
    let mut out = Vec::new();
    for item in &file.items {
        collect_item(item, 0, None, &mut out);
        // 多收一个符号用于判断「是否真的超过上限」；`Outline::ready` 负责截到
        // MAX_SYMBOLS 并置 truncated，恰好 4000 个不会被误报。
        if out.len() > MAX_SYMBOLS {
            break;
        }
    }
    ParseOutcome::Ok(out)
}

fn token_lines<T: Spanned>(node: &T) -> (u32, u32) {
    let span = node.span();
    (
        span.start().line.max(1) as u32,
        span.end().line.max(1) as u32,
    )
}

fn collect_item(item: &Item, depth: u32, parent: Option<u32>, out: &mut Vec<Symbol>) {
    if out.len() > MAX_SYMBOLS {
        return;
    }
    match item {
        Item::Impl(node) => {
            let (start, end) = token_lines(node);
            let name = impl_label(node);
            let index = push(out, name, KIND_IMPL, start, end, depth, parent);
            for member in &node.items {
                if let ImplItem::Fn(func) = member {
                    let (start, end) = token_lines(func);
                    push(
                        out,
                        func.sig.ident.to_string(),
                        KIND_FN,
                        start,
                        end,
                        depth + 1,
                        Some(index),
                    );
                }
            }
        }
        Item::Trait(node) => {
            let (start, end) = token_lines(node);
            let index = push(
                out,
                node.ident.to_string(),
                KIND_TRAIT,
                start,
                end,
                depth,
                parent,
            );
            for member in &node.items {
                if let TraitItem::Fn(func) = member {
                    let (start, end) = token_lines(func);
                    push(
                        out,
                        func.sig.ident.to_string(),
                        KIND_FN,
                        start,
                        end,
                        depth + 1,
                        Some(index),
                    );
                }
            }
        }
        Item::Mod(node) => {
            let (start, end) = token_lines(node);
            let index = push(
                out,
                node.ident.to_string(),
                KIND_MOD,
                start,
                end,
                depth,
                parent,
            );
            if let Some((_, items)) = &node.content {
                for child in items {
                    collect_item(child, depth + 1, Some(index), out);
                }
            }
        }
        Item::Fn(node) => {
            let (start, end) = token_lines(node);
            push(
                out,
                node.sig.ident.to_string(),
                KIND_FN,
                start,
                end,
                depth,
                parent,
            );
        }
        Item::Struct(node) => {
            let (start, end) = token_lines(node);
            push(
                out,
                node.ident.to_string(),
                KIND_STRUCT,
                start,
                end,
                depth,
                parent,
            );
        }
        Item::Enum(node) => {
            let (start, end) = token_lines(node);
            push(
                out,
                node.ident.to_string(),
                KIND_ENUM,
                start,
                end,
                depth,
                parent,
            );
        }
        _ => {}
    }
}

fn push(
    out: &mut Vec<Symbol>,
    name: String,
    kind: &str,
    start: u32,
    end: u32,
    depth: u32,
    parent: Option<u32>,
) -> u32 {
    let index = out.len() as u32;
    out.push(Symbol::new(name, kind, start, end, depth, parent));
    index
}

/// impl 的显示名：`Foo`（inherent）或 `Trait for Foo`（trait impl）
fn impl_label(node: &syn::ItemImpl) -> String {
    let self_label = type_label(&node.self_ty);
    match &node.trait_ {
        Some((path, _)) => format!("{} for {}", path_label(path), self_label),
        None => self_label,
    }
}

fn path_label(path: &syn::Path) -> String {
    path.segments
        .last()
        .map(|segment| segment.ident.to_string())
        .unwrap_or_else(|| "Trait".to_string())
}

/// 类型的短名：取路径末段（泛型参数不展开——大纲里要的是「哪个类型」）
fn type_label(ty: &syn::Type) -> String {
    match ty {
        syn::Type::Path(path) => path
            .path
            .segments
            .last()
            .map(|segment| segment.ident.to_string())
            .unwrap_or_else(|| "Type".to_string()),
        syn::Type::Reference(reference) => type_label(&reference.elem),
        _ => "Type".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::super::model::{KIND_ENUM, KIND_MOD, KIND_STRUCT, KIND_TRAIT};
    use super::*;

    fn symbols(source: &str) -> Vec<Symbol> {
        match parse_rust(source) {
            ParseOutcome::Ok(symbols) => symbols,
            ParseOutcome::Failed => panic!("source should parse: {source}"),
        }
    }

    const SAMPLE: &str = r#"
pub struct Alpha {
    pub id: u64,
}

enum Beta {
    One,
    Two,
}

trait Runner {
    fn run(&self) -> u32;
    fn stop(&self) {}
}

impl Runner for Alpha {
    fn run(&self) -> u32 {
        self.id
    }
}

impl Alpha {
    pub fn new(id: u64) -> Self {
        Self { id }
    }

    fn helper(&self) {}
}

fn standalone() {}

mod nested {
    pub fn inner() {}
}
"#;

    #[test]
    fn extracts_kinds_in_source_order() {
        let list = symbols(SAMPLE);
        let shape: Vec<(&str, &str)> = list
            .iter()
            .map(|symbol| (symbol.kind.as_str(), symbol.name.as_str()))
            .collect();
        assert_eq!(
            shape,
            vec![
                (KIND_STRUCT, "Alpha"),
                (KIND_ENUM, "Beta"),
                (KIND_TRAIT, "Runner"),
                (KIND_FN, "run"),
                (KIND_FN, "stop"),
                (KIND_IMPL, "Runner for Alpha"),
                (KIND_FN, "run"),
                (KIND_IMPL, "Alpha"),
                (KIND_FN, "new"),
                (KIND_FN, "helper"),
                (KIND_FN, "standalone"),
                (KIND_MOD, "nested"),
                (KIND_FN, "inner"),
            ]
        );
    }

    #[test]
    fn assigns_depth_and_parent_index() {
        let list = symbols(SAMPLE);
        // trait Runner 的成员
        let runner = list
            .iter()
            .position(|symbol| symbol.name == "Runner")
            .expect("trait Runner");
        assert_eq!(list[runner].depth, 0);
        assert_eq!(list[runner].parent_index, None);
        assert_eq!(list[runner + 1].depth, 1);
        assert_eq!(list[runner + 1].parent_index, Some(runner as u32));

        // impl Alpha 的成员
        let impl_alpha = list
            .iter()
            .position(|symbol| symbol.kind == KIND_IMPL && symbol.name == "Alpha")
            .expect("impl Alpha");
        assert_eq!(list[impl_alpha].depth, 0);
        for child in &list[impl_alpha + 1..impl_alpha + 3] {
            assert_eq!(child.depth, 1);
            assert_eq!(child.parent_index, Some(impl_alpha as u32));
        }

        // mod 里的 fn 是两层
        let nested = list
            .iter()
            .position(|symbol| symbol.kind == KIND_MOD)
            .expect("mod");
        assert_eq!(list[nested + 1].depth, 1);
        assert_eq!(list[nested + 1].parent_index, Some(nested as u32));
    }

    #[test]
    fn line_ranges_cover_the_whole_item() {
        let list = symbols(SAMPLE);
        let alpha = &list[0];
        // struct Alpha 占前 3 行（1 空行后开始）
        assert_eq!(alpha.start_line, 2);
        assert_eq!(alpha.end_line, 4, "struct 的结束行要落在右花括号上");

        let runner_impl = list
            .iter()
            .find(|symbol| symbol.name == "Runner for Alpha")
            .expect("trait impl");
        let run_fn = list
            .iter()
            .find(|symbol| {
                symbol.parent_index
                    == Some(list.iter().position(|s| s == runner_impl).unwrap() as u32)
            })
            .expect("impl 里的 run");
        assert_eq!(run_fn.start_line, 17);
        assert_eq!(run_fn.end_line, 19);
        assert!(runner_impl.end_line > run_fn.end_line);
    }

    #[test]
    fn reports_failure_instead_of_empty_success() {
        assert!(matches!(parse_rust("fn broken("), ParseOutcome::Failed));
        assert!(matches!(parse_rust(""), ParseOutcome::Ok(list) if list.is_empty()));
    }

    #[test]
    fn caps_symbol_count() {
        let source: String = (0..(MAX_SYMBOLS + 50))
            .map(|index| format!("fn f{index}() {{}}\n"))
            .collect();
        let ParseOutcome::Ok(list) = parse_rust(&source) else {
            panic!("should parse");
        };
        assert_eq!(list.len(), MAX_SYMBOLS + 1);
    }
}
