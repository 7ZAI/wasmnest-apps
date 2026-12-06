//! HTML 符号提取（`html5ever` tokenizer，语法级）
//!
//! HTML 没有「类与方法」，它的导航就是**结构与标识**：DOM 层级 + id。所以这里产出
//! 三种符号——`element` / `script` / `style`，显示名是标签名，有 `id` 时是
//! `tag#id`（大纲里一眼能认出「哪个节点」）。
//!
//! **只跑 tokenizer，不建 DOM**：层级靠一个显式的开标签栈维护（wasm 栈 512KiB，
//! 不能递归），结束行取自配对结束标签所在行。tokenizer 给的 `line_number` 就是
//! token 起始行，不用自己数字符。
//!
//! **HTML 解析永不失败**：tokenizer 对畸形输入是容错的（这是 HTML 的设计），所以
//! 这里没有 `ParseOutcome::Failed` 分支——`<div><span></div>` 这类错配只会让被跳过
//! 的元素提前收尾，不会整份文件没符号。真正「没有符号」只有一种：文件里没有标签。
//!
//! 重复 id **全部列出**：大纲是导航面不是校验器，悄悄丢掉第二个会让读者以为
//! 页面里只有一个。

use std::cell::RefCell;

use html5ever::tendril::StrTendril;
use html5ever::tokenizer::{
    BufferQueue, TagKind, Token, TokenSink, TokenSinkResult, Tokenizer, TokenizerOpts,
};

use super::model::{Symbol, KIND_ELEMENT, KIND_SCRIPT, KIND_STYLE, MAX_SYMBOLS};
use super::parse::ParseOutcome;

/// HTML 空元素：写了结束标签也无效，tokenizer 不会替我们收尾
const VOID_ELEMENTS: &[&str] = &[
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source",
    "track", "wbr",
];

/// 一个还没收尾的元素：记下它的符号下标，等结束标签回来补结束行
struct OpenElement {
    /// 标签名（小写；tokenizer 已归一化），用于配对结束标签
    name: String,
    /// 它在符号数组里的下标
    index: u32,
}

#[derive(Default)]
struct Collector {
    symbols: Vec<Symbol>,
    open: Vec<OpenElement>,
    /// 见过的最大行号：文档结束时给还没收尾的元素兜底（未闭合的 `<div>`）
    last_line: u32,
}

impl Collector {
    fn line(line_number: u64) -> u32 {
        line_number.max(1).min(u32::MAX as u64) as u32
    }

    fn start_tag(&mut self, tag: &html5ever::tokenizer::Tag, line: u32) {
        if self.symbols.len() > MAX_SYMBOLS {
            return;
        }
        let name = tag.name.as_ref().to_string();
        let id = tag
            .attrs
            .iter()
            .find(|attribute| attribute.name.local.as_ref() == "id")
            .map(|attribute| attribute.value.to_string())
            .filter(|value| !value.is_empty());
        let label = match id {
            Some(id) => format!("{name}#{id}"),
            None => name.clone(),
        };
        let kind = match name.as_str() {
            "script" => KIND_SCRIPT,
            "style" => KIND_STYLE,
            _ => KIND_ELEMENT,
        };
        let index = self.symbols.len() as u32;
        let parent = self.open.last().map(|element| element.index);
        self.symbols.push(Symbol::new(
            label,
            kind,
            line,
            line,
            self.open.len() as u32,
            parent,
        ));
        // 自闭合与空元素当场收尾（结束行 = 起始行），不进开标签栈
        if tag.self_closing || VOID_ELEMENTS.contains(&name.as_str()) {
            return;
        }
        self.open.push(OpenElement { name, index });
    }

    /// 结束标签：从栈顶往下找最近的同名元素，把它和压在它上面的元素一起收尾。
    /// 找不到（多余的 `</div>`）就忽略——畸形输入不该让栈错乱。
    fn end_tag(&mut self, name: &str, line: u32) {
        let Some(position) = self.open.iter().rposition(|element| element.name == name) else {
            return;
        };
        for element in self.open.drain(position..) {
            if let Some(symbol) = self.symbols.get_mut(element.index as usize) {
                symbol.end_line = line.max(symbol.start_line);
            }
        }
    }

    /// 文档结束：仍未闭合的元素结束行落在最后见过的行上
    fn finish(&mut self) {
        let line = self.last_line;
        for element in self.open.drain(..) {
            if let Some(symbol) = self.symbols.get_mut(element.index as usize) {
                symbol.end_line = line.max(symbol.start_line);
            }
        }
    }
}

struct Sink {
    collector: RefCell<Collector>,
}

impl TokenSink for Sink {
    type Handle = ();

    fn process_token(&self, token: Token, line_number: u64) -> TokenSinkResult<()> {
        let mut collector = self.collector.borrow_mut();
        let line = Collector::line(line_number);
        collector.last_line = collector.last_line.max(line);
        if let Token::TagToken(tag) = &token {
            match tag.kind {
                TagKind::StartTag => collector.start_tag(tag, line),
                TagKind::EndTag => {
                    let name = tag.name.as_ref().to_string();
                    collector.end_tag(&name, line);
                }
            }
        }
        TokenSinkResult::Continue
    }
}

/// 把 HTML 源码解析成扁平符号数组（深度优先顺序：父元素后紧跟其子元素）
pub fn parse_html(source: &str) -> ParseOutcome {
    let sink = Sink {
        collector: RefCell::new(Collector::default()),
    };
    let tokenizer = Tokenizer::new(sink, TokenizerOpts::default());
    let input = BufferQueue::default();
    input.push_back(StrTendril::from(source));
    let _ = tokenizer.feed(&input);
    tokenizer.end();

    let mut collector = tokenizer.sink.collector.into_inner();
    collector.finish();
    ParseOutcome::Ok(collector.symbols)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn symbols(source: &str) -> Vec<Symbol> {
        match parse_html(source) {
            ParseOutcome::Ok(symbols) => symbols,
            ParseOutcome::Failed => panic!("HTML parsing never fails: {source}"),
        }
    }

    fn shape(list: &[Symbol]) -> Vec<(&str, &str, u32)> {
        list.iter()
            .map(|symbol| (symbol.kind.as_str(), symbol.name.as_str(), symbol.depth))
            .collect()
    }

    const NESTED: &str = r#"<!DOCTYPE html>
<html>
  <head>
    <title>demo</title>
  </head>
  <body>
    <div id="app">
      <section id="panel">
        <p>text</p>
      </section>
    </div>
  </body>
</html>
"#;

    #[test]
    fn nests_elements_by_dom_depth() {
        let list = symbols(NESTED);
        assert_eq!(
            shape(&list),
            vec![
                (KIND_ELEMENT, "html", 0),
                (KIND_ELEMENT, "head", 1),
                (KIND_ELEMENT, "title", 2),
                (KIND_ELEMENT, "body", 1),
                (KIND_ELEMENT, "div#app", 2),
                (KIND_ELEMENT, "section#panel", 3),
                (KIND_ELEMENT, "p", 4),
            ]
        );
        // 父下标指向直接父元素，不是「上一个符号」
        let app = list
            .iter()
            .position(|symbol| symbol.name == "div#app")
            .expect("div#app");
        let panel = list
            .iter()
            .position(|symbol| symbol.name == "section#panel")
            .expect("section#panel");
        assert_eq!(list[panel].parent_index, Some(app as u32));
        assert_eq!(list[app].parent_index, Some(3), "div#app 的父是 body");
    }

    #[test]
    fn line_ranges_follow_the_matching_tags() {
        let list = symbols(NESTED);
        let app = list
            .iter()
            .find(|symbol| symbol.name == "div#app")
            .expect("div#app");
        assert_eq!(app.start_line, 7);
        assert_eq!(app.end_line, 11, "结束行落在配对的 </div> 上");

        let title = list
            .iter()
            .find(|symbol| symbol.name == "title")
            .expect("title");
        assert_eq!((title.start_line, title.end_line), (4, 4));
    }

    #[test]
    fn duplicate_ids_are_all_listed() {
        let source = "<div id=\"row\"></div>\n<div id=\"row\"></div>\n<span id=\"row\"></span>\n";
        let list = symbols(source);
        let rows: Vec<&Symbol> = list
            .iter()
            .filter(|symbol| symbol.name.ends_with("#row"))
            .collect();
        assert_eq!(rows.len(), 3, "重复 id 必须全部列出: {list:?}");
        assert_eq!(
            rows.iter()
                .map(|symbol| symbol.start_line)
                .collect::<Vec<_>>(),
            vec![1, 2, 3]
        );
    }

    #[test]
    fn documents_without_ids_still_yield_structure() {
        let list = symbols("<ul>\n  <li>one</li>\n  <li>two</li>\n</ul>\n");
        assert_eq!(
            shape(&list),
            vec![
                (KIND_ELEMENT, "ul", 0),
                (KIND_ELEMENT, "li", 1),
                (KIND_ELEMENT, "li", 1),
            ]
        );
        assert!(list.iter().all(|symbol| !symbol.name.contains('#')));
    }

    #[test]
    fn self_closing_and_void_elements_end_on_their_own_line() {
        let source =
            "<div>\n  <img src=\"a.png\" />\n  <br>\n  <input type=\"text\">\n  <span />\n</div>\n";
        let list = symbols(source);
        let by_name = |name: &str| {
            list.iter()
                .find(|symbol| symbol.name == name)
                .unwrap_or_else(|| panic!("{name} should be present: {list:?}"))
        };
        assert_eq!((by_name("img").start_line, by_name("img").end_line), (2, 2));
        assert_eq!((by_name("br").start_line, by_name("br").end_line), (3, 3));
        assert_eq!(
            (by_name("input").start_line, by_name("input").end_line),
            (4, 4)
        );
        assert_eq!(
            (by_name("span").start_line, by_name("span").end_line),
            (5, 5)
        );
        // 空元素不进栈：`</div>` 只收 div 自己，子元素早已收尾
        assert_eq!(by_name("div").end_line, 6);
        assert_eq!(by_name("img").parent_index, Some(0));
    }

    #[test]
    fn inline_script_and_style_are_jumpable_nodes() {
        let source = "<head>\n  <style>\n    body { margin: 0 }\n  </style>\n  <script>\n    const a = 1\n  </script>\n</head>\n";
        let list = symbols(source);
        assert_eq!(
            shape(&list),
            vec![
                (KIND_ELEMENT, "head", 0),
                (KIND_STYLE, "style", 1),
                (KIND_SCRIPT, "script", 1),
            ]
        );
        let script = &list[2];
        assert_eq!((script.start_line, script.end_line), (5, 7));
    }

    #[test]
    fn malformed_nesting_closes_skipped_elements_instead_of_failing() {
        // `<span>` 没有自己的结束标签：被 `</div>` 顺带收尾
        let list = symbols("<div>\n  <span>text\n</div>\n");
        assert_eq!(
            shape(&list),
            vec![(KIND_ELEMENT, "div", 0), (KIND_ELEMENT, "span", 1)]
        );
        assert_eq!(list[1].end_line, 3);
        // 多余的结束标签不把栈搞乱
        let stray = symbols("<p>a</p></div></span>");
        assert_eq!(shape(&stray), vec![(KIND_ELEMENT, "p", 0)]);
    }

    #[test]
    fn unclosed_elements_end_on_the_last_line_of_the_document() {
        // 未闭合的元素一直延伸到文件末尾。行口径与前端一致：末尾的空行也算一行，
        // 所以带尾换行的源码结束行是 3 而不是 2
        let list = symbols("<div>\n  <p>open\n");
        assert_eq!(list[0].end_line, 3);
        assert_eq!(list[1].end_line, 3);

        let tight = symbols("<div>\n  <p>open");
        assert_eq!(tight[0].end_line, 2);
        assert_eq!(tight[1].end_line, 2);
    }

    #[test]
    fn comments_doctype_and_text_do_not_produce_symbols() {
        let list = symbols("<!-- note -->\n<!DOCTYPE html>\njust text\n");
        assert!(list.is_empty(), "{list:?}");
    }

    #[test]
    fn caps_symbol_count_without_dangling_parents() {
        let source: String = (0..(MAX_SYMBOLS + 50))
            .map(|index| format!("<i id=\"n{index}\"></i>\n"))
            .collect();
        let ParseOutcome::Ok(list) = parse_html(&source) else {
            panic!("HTML parsing never fails");
        };
        assert_eq!(list.len(), MAX_SYMBOLS + 1);
        assert!(list.iter().all(|symbol| symbol.parent_index.is_none()));
    }
}
