//! TypeScript / JavaScript 符号提取（`oxc_parser`，语法树级，接受近似）
//!
//! 只回答「这份文件里有哪些可跳转的结构」，不做类型推导与名字解析：
//! - `class` / `interface` / `function`：函数声明，以及初始化为函数或类表达式的变量；
//! - 类与接口的成员归到父节点下：方法（含构造器、存取器）是 `method`，字段是 `property`。
//!
//! 其余声明不产生符号（`enum` / `type` / `namespace`、普通变量、对象字面量的成员），
//! 但它们内部声明的符号照常提取，挂在**最近的外层符号**下——中间隔着的块语句与
//! 控制流不占层级。函数参数默认值里的表达式不展开。
//!
//! 父子关系由遍历时的位置决定，不靠名字配对：两个类各有同名方法时互不串。
//!
//! 遍历用显式栈而不是递归：表达式的 AST 可以很深（`a + b + c + …` 每多一项就多一层，
//! 压缩产物里上千层并不罕见），而插件的 wasm 栈只有 512 KiB。

use std::iter::DoubleEndedIterator;

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    Argument, ArrayExpressionElement, ArrowFunctionBody, ArrowFunctionExpression, AssignmentTarget,
    BindingPattern, ChainElement, Class, ClassElement, Declaration, Decorator,
    ExportDefaultDeclarationKind, Expression, ForStatementInit, ForStatementLeft, Function,
    JSXAttributeItem, JSXAttributeValue, JSXChild, MemberExpression, MethodDefinitionKind,
    ObjectPropertyKind, Program, PropertyKey, SimpleAssignmentTarget, Statement, SwitchCase,
    TSInterfaceDeclaration, TSMethodSignatureKind, TSNamespaceDeclarationBody, TSSignature,
    VariableDeclaration, VariableDeclarator,
};
use oxc_parser::Parser;
use oxc_span::{GetSpan, SourceType, Span};

use super::model::{
    Symbol, KIND_CLASS, KIND_FUNCTION, KIND_INTERFACE, KIND_METHOD, KIND_PROPERTY, MAX_SYMBOLS,
};
use super::parse::ParseOutcome;

/// 匿名的默认导出（`export default class { … }`）在源码里没有名字；大纲里用这个占位，
/// 让它的成员有地方挂
const DEFAULT_EXPORT_NAME: &str = "(default)";

/// 把 TypeScript / JavaScript 源码解析成扁平符号数组（深度优先顺序：父符号后紧跟其成员）
///
/// `file_path` 只用来判方言（TS / TSX / JSX / 模块种类），不做任何文件访问。
///
/// 语法错误就是失败：解析器遇到意外的 token 会整棵放弃，不给半棵树，所以这里返回
/// [`ParseOutcome::Failed`]，由调用方显性说明「解析失败」而不是当成「没有符号」。
/// 只有不影响结构的词法层问题（未闭合的块注释、非法字符）才带着告警照常出大纲。
pub fn parse_ts(file_path: &str, source: &str) -> ParseOutcome {
    let Ok(mut source_type) = SourceType::from_path(file_path) else {
        return ParseOutcome::Failed;
    };
    // 非 TypeScript 的文件一律允许 JSX：React 组件写在 `.js` 里很常见，TypeScript 与
    // babel 都这么处理。TS 文件不开，否则泛型箭头函数 `<T>(x) => x` 会被当成 JSX
    if !source_type.is_typescript() {
        source_type = source_type.with_jsx(true);
    }
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, source, source_type).parse();
    if parsed.fatal_error {
        return ParseOutcome::Failed;
    }
    let mut collector = Collector::new(source);
    collector.walk(&parsed.program);
    ParseOutcome::Ok(collector.finish())
}

/// 变量初始化式的本体是一个函数或类
enum Value<'a> {
    Function(&'a Function<'a>),
    Arrow(&'a ArrowFunctionExpression<'a>),
    Class(&'a Class<'a>),
}

/// 外面只是套了层壳的表达式：括号，以及 TypeScript 的类型包裹（`as` / `satisfies` /
/// `<T>x` / `!`）。返回壳里的表达式
fn unwrap_shell<'a>(expression: &'a Expression<'a>) -> Option<&'a Expression<'a>> {
    match expression {
        Expression::ParenthesizedExpression(wrapped) => Some(&wrapped.expression),
        Expression::TSAsExpression(wrapped) => Some(&wrapped.expression),
        Expression::TSSatisfiesExpression(wrapped) => Some(&wrapped.expression),
        Expression::TSTypeAssertion(wrapped) => Some(&wrapped.expression),
        Expression::TSNonNullExpression(wrapped) => Some(&wrapped.expression),
        _ => None,
    }
}

/// 剥掉括号与类型包裹，看变量初始化式的本体是不是函数或类
fn init_value<'a>(mut expr: &'a Expression<'a>) -> Option<Value<'a>> {
    loop {
        match expr {
            Expression::FunctionExpression(function) => return Some(Value::Function(function)),
            Expression::ArrowFunctionExpression(arrow) => return Some(Value::Arrow(arrow)),
            Expression::ClassExpression(class) => return Some(Value::Class(class)),
            _ => expr = unwrap_shell(expr)?,
        }
    }
}

/// 成员名的显示文本
fn key_name(key: &PropertyKey<'_>, source: &str) -> String {
    match key {
        PropertyKey::StaticIdentifier(name) => name.name.as_str().to_string(),
        PropertyKey::PrivateIdentifier(name) => format!("#{}", name.name.as_str()),
        // 字符串键取转义已解开的值（`'data-id'` → `data-id`）；含孤立代理项时退回源码原文
        PropertyKey::StaticStringLiteral(literal) => match literal.value.as_str() {
            Some(value) => value.to_string(),
            None => key_text(key, source),
        },
        // 计算属性名带上括号，与源码里看到的一致（`[Symbol.iterator]`）
        _ if key.is_computed() => format!("[{}]", key_text(key, source)),
        // 数字键：取源码原文
        _ => key_text(key, source),
    }
}

/// 成员名在源码里的原文
fn key_text(key: &PropertyKey<'_>, source: &str) -> String {
    let span = key.span();
    source
        .get(span.start as usize..span.end as usize)
        .unwrap_or("(unknown)")
        .to_string()
}

/// 带存取器前缀的显示名（同一个名字的读、写两个存取器要能分开）
fn accessor_name(key: &PropertyKey<'_>, prefix: &str, source: &str) -> String {
    format!("{} {}", prefix, key_name(key, source))
}

/// 声明的跨度：写在声明上方的装饰器并入跨度——按跨度折叠时才不会把装饰器留在折叠区外
fn decorated_span(span: Span, decorators: &[Decorator<'_>]) -> Span {
    match decorators.first() {
        Some(first) => Span::new(first.span.start.min(span.start), span.end),
        None => span,
    }
}

/// 行首偏移表：把字节偏移换成行号（1 起）
struct LineIndex {
    /// 每一行第一个字节的偏移；下标 = 行号 - 1
    starts: Vec<u32>,
}

impl LineIndex {
    fn new(source: &str) -> Self {
        let starts = std::iter::once(0)
            .chain(
                source
                    .bytes()
                    .enumerate()
                    .filter_map(|(index, byte)| (byte == b'\n').then_some(index as u32 + 1)),
            )
            .collect();
        Self { starts }
    }

    fn line(&self, offset: u32) -> u32 {
        match self.starts.binary_search(&offset) {
            Ok(index) => index as u32 + 1,
            Err(index) => index as u32,
        }
    }

    /// 跨度覆盖的行范围
    fn lines(&self, span: Span) -> (u32, u32) {
        let start = self.line(span.start);
        // 结束偏移是开区间：退一个字节才是最后一个字符所在的行
        let end = self.line(span.end.saturating_sub(1).max(span.start));
        (start, end.max(start))
    }
}

/// 遍历坐标：当前所在符号（父下标）与缩进层级；顶层两者为空 / 0
#[derive(Clone, Copy)]
struct Frame {
    parent: Option<u32>,
    depth: u32,
}

const TOP: Frame = Frame {
    parent: None,
    depth: 0,
};

/// 待访问的节点
#[derive(Clone, Copy)]
enum Node<'a> {
    Statement(&'a Statement<'a>),
    Declaration(&'a Declaration<'a>),
    Expression(&'a Expression<'a>),
    /// 语句列表：程序体、块、函数体、switch 分支、类静态块、命名空间体
    Statements(&'a [Statement<'a>]),
    Declarator(&'a VariableDeclarator<'a>),
    /// 表达式位置上的函数 / 箭头函数 / 类
    Function(&'a Function<'a>),
    Arrow(&'a ArrowFunctionExpression<'a>),
    Class(&'a Class<'a>),
    ClassElements(&'a [ClassElement<'a>]),
    ClassElement(&'a ClassElement<'a>),
    Interface(&'a TSInterfaceDeclaration<'a>),
    SwitchCases(&'a [SwitchCase<'a>]),
    SwitchCase(&'a SwitchCase<'a>),
    NamespaceBody(&'a TSNamespaceDeclarationBody<'a>),
    ForInit(&'a ForStatementInit<'a>),
    ForLeft(&'a ForStatementLeft<'a>),
    /// 以下都只是容器：走过去找更深处的符号，本身不产生符号
    Arguments(&'a [Argument<'a>]),
    ArrayElements(&'a [ArrayExpressionElement<'a>]),
    ObjectProperties(&'a [ObjectPropertyKind<'a>]),
    JsxAttributes(&'a [JSXAttributeItem<'a>]),
    JsxChildren(&'a [JSXChild<'a>]),
    AssignmentTarget(&'a AssignmentTarget<'a>),
    ChainElement(&'a ChainElement<'a>),
}

/// 显式栈遍历器：出栈即源码顺序（父节点先于子节点、同级按出现先后）
struct Collector<'a> {
    source: &'a str,
    lines: LineIndex,
    out: Vec<Symbol>,
    stack: Vec<(Node<'a>, Frame)>,
}

impl<'a> Collector<'a> {
    fn new(source: &'a str) -> Self {
        Self {
            lines: LineIndex::new(source),
            source,
            out: Vec::new(),
            stack: Vec::new(),
        }
    }

    fn walk(&mut self, program: &'a Program<'a>) {
        self.push_statements(&program.body, TOP);
        while let Some((node, frame)) = self.stack.pop() {
            // 父符号总在子符号之前入列，所以到上限即停不会留下指向被裁掉节点的父下标；
            // 多收一个用于区分「恰好 4000」与「确实超限」。
            if self.out.len() > MAX_SYMBOLS {
                break;
            }
            self.visit(node, frame);
        }
    }

    fn finish(self) -> Vec<Symbol> {
        self.out
    }

    /// 把一组子节点按**源码顺序**压栈（逆序压入，出栈时即源码顺序）
    fn push_nodes<I>(&mut self, nodes: I, frame: Frame)
    where
        I: IntoIterator<Item = Option<Node<'a>>>,
        I::IntoIter: DoubleEndedIterator,
    {
        self.stack
            .extend(nodes.into_iter().flatten().rev().map(|node| (node, frame)));
    }

    fn push_expressions<I>(&mut self, expressions: I, frame: Frame)
    where
        I: IntoIterator<Item = &'a Expression<'a>>,
        I::IntoIter: DoubleEndedIterator,
    {
        self.stack.extend(
            expressions
                .into_iter()
                .rev()
                .map(|expression| (Node::Expression(expression), frame)),
        );
    }

    fn push_statements(&mut self, statements: &'a [Statement<'a>], frame: Frame) {
        self.push_nodes(
            statements
                .iter()
                .map(|statement| Some(Node::Statement(statement))),
            frame,
        );
    }

    /// 把一个表达式压栈：绝大多数节点只有一两处要往下走，用它省掉重复的入栈样板
    fn push_expression(&mut self, expression: &'a Expression<'a>, frame: Frame) {
        self.stack.push((Node::Expression(expression), frame));
    }

    /// 入列一个符号，返回「它内部」的遍历坐标
    fn emit(&mut self, name: String, kind: &str, span: Span, frame: Frame) -> Frame {
        // 兜底：接口成员等一次 visit 内批量 emit 的路径不能把上限顶穿
        if self.out.len() > MAX_SYMBOLS {
            return Frame {
                parent: None,
                depth: frame.depth,
            };
        }
        let index = self.out.len() as u32;
        let (start_line, end_line) = self.lines.lines(span);
        self.out.push(Symbol::new(
            name,
            kind,
            start_line,
            end_line,
            frame.depth,
            frame.parent,
        ));
        Frame {
            parent: Some(index),
            depth: frame.depth + 1,
        }
    }

    fn visit(&mut self, node: Node<'a>, frame: Frame) {
        match node {
            Node::Statement(statement) => self.visit_statement(statement, frame),
            Node::Declaration(declaration) => self.visit_declaration(declaration, frame),
            Node::Expression(expression) => self.visit_expression(expression, frame),
            Node::Statements(statements) => self.push_statements(statements, frame),
            Node::Declarator(declarator) => self.visit_declarator(declarator, frame),
            Node::Function(function) => self.declare_function(function, None, frame),
            Node::Arrow(arrow) => self.push_arrow_body(arrow, frame),
            Node::Class(class) => self.declare_class(class, None, class.span, frame),
            Node::ClassElements(elements) => self.push_nodes(
                elements
                    .iter()
                    .map(|element| Some(Node::ClassElement(element))),
                frame,
            ),
            Node::ClassElement(element) => self.visit_class_element(element, frame),
            Node::Interface(interface) => self.declare_interface(interface, frame),
            Node::SwitchCases(cases) => {
                self.push_nodes(cases.iter().map(|case| Some(Node::SwitchCase(case))), frame)
            }
            Node::SwitchCase(case) => self.push_nodes(
                [
                    case.test.as_ref().map(Node::Expression),
                    Some(Node::Statements(&case.consequent)),
                ],
                frame,
            ),
            Node::NamespaceBody(body) => match body {
                TSNamespaceDeclarationBody::TSNamespaceDeclaration(inner) => {
                    self.stack.push((Node::NamespaceBody(&inner.body), frame));
                }
                TSNamespaceDeclarationBody::TSModuleBlock(block) => {
                    self.push_statements(&block.body, frame);
                }
            },
            Node::ForInit(init) => match init {
                ForStatementInit::VariableDeclaration(variables) => {
                    self.visit_variable_declaration(variables, frame);
                }
                other => self.push_nodes([other.as_expression().map(Node::Expression)], frame),
            },
            Node::ForLeft(left) => match left {
                ForStatementLeft::VariableDeclaration(variables) => {
                    self.visit_variable_declaration(variables, frame);
                }
                other => self.push_nodes(
                    [other.as_assignment_target().map(Node::AssignmentTarget)],
                    frame,
                ),
            },
            Node::Arguments(arguments) => {
                for argument in arguments.iter().rev() {
                    match argument {
                        Argument::SpreadElement(spread) => {
                            self.stack.push((Node::Expression(&spread.argument), frame));
                        }
                        other => {
                            if let Some(expression) = other.as_expression() {
                                self.stack.push((Node::Expression(expression), frame));
                            }
                        }
                    }
                }
            }
            Node::ArrayElements(elements) => {
                for element in elements.iter().rev() {
                    match element {
                        ArrayExpressionElement::SpreadElement(spread) => {
                            self.stack.push((Node::Expression(&spread.argument), frame));
                        }
                        other => {
                            if let Some(expression) = other.as_expression() {
                                self.stack.push((Node::Expression(expression), frame));
                            }
                        }
                    }
                }
            }
            Node::ObjectProperties(properties) => {
                for property in properties.iter().rev() {
                    match property {
                        ObjectPropertyKind::ObjectProperty(entry) => {
                            self.stack.push((Node::Expression(&entry.value), frame));
                            // 计算属性名 `[foo]` 里的表达式
                            self.push_nodes(
                                [entry.key.as_expression().map(Node::Expression)],
                                frame,
                            );
                        }
                        ObjectPropertyKind::MethodProperty(method) => {
                            self.stack.push((Node::Function(&method.value), frame));
                            self.push_nodes(
                                [method.key.as_expression().map(Node::Expression)],
                                frame,
                            );
                        }
                        ObjectPropertyKind::SpreadProperty(spread) => {
                            self.stack.push((Node::Expression(&spread.argument), frame));
                        }
                    }
                }
            }
            Node::JsxAttributes(attributes) => {
                for attribute in attributes.iter().rev() {
                    match attribute {
                        JSXAttributeItem::Attribute(attribute) => match &attribute.value {
                            Some(JSXAttributeValue::ExpressionContainer(container)) => {
                                self.push_nodes(
                                    [container.expression.as_expression().map(Node::Expression)],
                                    frame,
                                );
                            }
                            Some(JSXAttributeValue::Element(element)) => self.push_jsx(
                                &element.opening_element.attributes,
                                &element.children,
                                frame,
                            ),
                            Some(JSXAttributeValue::Fragment(fragment)) => {
                                self.stack
                                    .push((Node::JsxChildren(&fragment.children), frame));
                            }
                            Some(JSXAttributeValue::StringLiteral(_)) | None => {}
                        },
                        JSXAttributeItem::SpreadAttribute(spread) => {
                            self.stack.push((Node::Expression(&spread.argument), frame));
                        }
                    }
                }
            }
            Node::JsxChildren(children) => {
                for child in children.iter().rev() {
                    match child {
                        JSXChild::Element(element) => self.push_jsx(
                            &element.opening_element.attributes,
                            &element.children,
                            frame,
                        ),
                        JSXChild::Fragment(fragment) => {
                            self.stack
                                .push((Node::JsxChildren(&fragment.children), frame));
                        }
                        JSXChild::ExpressionContainer(container) => {
                            self.push_nodes(
                                [container.expression.as_expression().map(Node::Expression)],
                                frame,
                            );
                        }
                        JSXChild::Spread(spread) => {
                            self.stack
                                .push((Node::Expression(&spread.expression), frame));
                        }
                        JSXChild::Text(_) => {}
                    }
                }
            }
            Node::AssignmentTarget(target) => {
                if let Some(simple) = target.as_simple_assignment_target() {
                    self.visit_simple_target(simple, frame);
                }
            }
            Node::ChainElement(element) => match element {
                ChainElement::CallExpression(call) => self.push_nodes(
                    [
                        Some(Node::Expression(&call.callee)),
                        Some(Node::Arguments(&call.arguments)),
                    ],
                    frame,
                ),
                ChainElement::TSNonNullExpression(wrapped) => {
                    self.stack
                        .push((Node::Expression(&wrapped.expression), frame));
                }
                other => {
                    if let Some(member) = other.as_member_expression() {
                        self.visit_member(member, frame);
                    }
                }
            },
        }
    }

    fn visit_statement(&mut self, statement: &'a Statement<'a>, frame: Frame) {
        use Statement::*;
        match statement {
            BlockStatement(block) => self.push_statements(&block.body, frame),
            BreakStatement(_) | ContinueStatement(_) | DebuggerStatement(_) | EmptyStatement(_) => {
            }
            DoWhileStatement(loop_) => self.push_nodes(
                [
                    Some(Node::Statement(&loop_.body)),
                    Some(Node::Expression(&loop_.test)),
                ],
                frame,
            ),
            ExpressionStatement(wrapped) => {
                self.stack
                    .push((Node::Expression(&wrapped.expression), frame));
            }
            ForInStatement(loop_) => self.visit_for(&loop_.left, &loop_.right, &loop_.body, frame),
            ForOfStatement(loop_) => self.visit_for(&loop_.left, &loop_.right, &loop_.body, frame),
            ForStatement(loop_) => {
                self.stack.push((Node::Statement(&loop_.body), frame));
                self.push_nodes(
                    [
                        loop_.update.as_ref().map(Node::Expression),
                        loop_.test.as_ref().map(Node::Expression),
                        loop_.init.as_ref().map(Node::ForInit),
                    ],
                    frame,
                );
            }
            IfStatement(branch) => self.push_nodes(
                [
                    Some(Node::Expression(&branch.test)),
                    Some(Node::Statement(&branch.consequent)),
                    branch.alternate.as_ref().map(Node::Statement),
                ],
                frame,
            ),
            LabeledStatement(labeled) => {
                self.stack.push((Node::Statement(&labeled.body), frame));
            }
            ReturnStatement(returned) => {
                self.push_nodes([returned.argument.as_ref().map(Node::Expression)], frame);
            }
            SwitchStatement(switch_) => self.push_nodes(
                [
                    Some(Node::Expression(&switch_.discriminant)),
                    Some(Node::SwitchCases(&switch_.cases)),
                ],
                frame,
            ),
            ThrowStatement(thrown) => {
                self.stack.push((Node::Expression(&thrown.argument), frame));
            }
            TryStatement(try_) => self.push_nodes(
                [
                    Some(Node::Statements(&try_.block.body)),
                    try_.handler
                        .as_ref()
                        .map(|clause| Node::Statements(&clause.body.body)),
                    try_.finalizer
                        .as_ref()
                        .map(|block| Node::Statements(&block.body)),
                ],
                frame,
            ),
            WhileStatement(loop_) => self.push_nodes(
                [
                    Some(Node::Expression(&loop_.test)),
                    Some(Node::Statement(&loop_.body)),
                ],
                frame,
            ),
            WithStatement(with) => self.push_nodes(
                [
                    Some(Node::Expression(&with.object)),
                    Some(Node::Statement(&with.body)),
                ],
                frame,
            ),

            VariableDeclaration(variables) => self.visit_variable_declaration(variables, frame),
            FunctionDeclaration(function) => self.declare_function(function, None, frame),
            ClassDeclaration(class) => self.declare_class(class, None, class.span, frame),
            TSInterfaceDeclaration(interface) => self.declare_interface(interface, frame),
            TSNamespaceDeclaration(namespace) => {
                self.stack
                    .push((Node::NamespaceBody(&namespace.body), frame));
            }
            TSExternalModuleDeclaration(module) => {
                if let Some(block) = &module.body {
                    self.push_statements(&block.body, frame);
                }
            }
            TSGlobalDeclaration(global) => self.push_statements(&global.body.body, frame),
            TSTypeAliasDeclaration(_) | TSEnumDeclaration(_) | TSImportEqualsDeclaration(_) => {}
            ImportDeclaration(_)
            | ExportAllDeclaration(_)
            | ExportNamedDeclaration(_)
            | ExportFromDeclaration(_)
            | TSNamespaceExportDeclaration(_) => {}
            ExportDeclaration(export) => self.visit_declaration(&export.declaration, frame),
            ExportDefaultDeclaration(export) => {
                self.visit_default_export(&export.declaration, frame);
            }
            TSExportAssignment(export) => {
                self.stack
                    .push((Node::Expression(&export.expression), frame));
            }
        }
    }

    fn visit_declaration(&mut self, declaration: &'a Declaration<'a>, frame: Frame) {
        match declaration {
            Declaration::VariableDeclaration(variables) => {
                self.visit_variable_declaration(variables, frame);
            }
            Declaration::FunctionDeclaration(function) => {
                self.declare_function(function, None, frame);
            }
            Declaration::ClassDeclaration(class) => {
                self.declare_class(class, None, class.span, frame);
            }
            Declaration::TSInterfaceDeclaration(interface) => {
                self.declare_interface(interface, frame);
            }
            Declaration::TSNamespaceDeclaration(namespace) => {
                self.stack
                    .push((Node::NamespaceBody(&namespace.body), frame));
            }
            Declaration::TSExternalModuleDeclaration(module) => {
                if let Some(block) = &module.body {
                    self.push_statements(&block.body, frame);
                }
            }
            Declaration::TSGlobalDeclaration(global) => {
                self.push_statements(&global.body.body, frame)
            }
            Declaration::TSTypeAliasDeclaration(_)
            | Declaration::TSEnumDeclaration(_)
            | Declaration::TSImportEqualsDeclaration(_) => {}
        }
    }

    fn visit_default_export(&mut self, export: &'a ExportDefaultDeclarationKind<'a>, frame: Frame) {
        match export {
            ExportDefaultDeclarationKind::FunctionDeclaration(function) => {
                self.declare_function(function, Some(DEFAULT_EXPORT_NAME), frame);
            }
            ExportDefaultDeclarationKind::ClassDeclaration(class) => {
                self.declare_class(class, Some(DEFAULT_EXPORT_NAME), class.span, frame);
            }
            ExportDefaultDeclarationKind::TSInterfaceDeclaration(interface) => {
                self.declare_interface(interface, frame);
            }
            other => self.push_nodes([other.as_expression().map(Node::Expression)], frame),
        }
    }

    /// `for-in` / `for-of`：左侧可能是变量声明（`for (const f = … of xs)`）
    fn visit_for(
        &mut self,
        left: &'a ForStatementLeft<'a>,
        right: &'a Expression<'a>,
        body: &'a Statement<'a>,
        frame: Frame,
    ) {
        self.push_nodes(
            [
                Some(Node::ForLeft(left)),
                Some(Node::Expression(right)),
                Some(Node::Statement(body)),
            ],
            frame,
        );
    }

    fn visit_variable_declaration(&mut self, variables: &'a VariableDeclaration<'a>, frame: Frame) {
        self.push_nodes(
            variables
                .declarations
                .iter()
                .map(|declarator| Some(Node::Declarator(declarator))),
            frame,
        );
    }

    /// 变量声明：初始化式是函数或类时，变量名就是符号名；其余只往初始化式里走
    fn visit_declarator(&mut self, declarator: &'a VariableDeclarator<'a>, frame: Frame) {
        let init = declarator.init.as_ref();
        let BindingPattern::BindingIdentifier(binding) = &declarator.id else {
            // 解构声明没有单一名字可显示
            self.push_nodes([init.map(Node::Expression)], frame);
            return;
        };
        match init.and_then(init_value) {
            Some(Value::Function(function)) => {
                let inner = self.emit(
                    binding.name.as_str().to_string(),
                    KIND_FUNCTION,
                    declarator.span,
                    frame,
                );
                self.push_function_body(function, inner);
            }
            Some(Value::Arrow(arrow)) => {
                let inner = self.emit(
                    binding.name.as_str().to_string(),
                    KIND_FUNCTION,
                    declarator.span,
                    frame,
                );
                self.push_arrow_body(arrow, inner);
            }
            Some(Value::Class(class)) => {
                self.declare_class(class, Some(binding.name.as_str()), declarator.span, frame)
            }
            // 普通变量不占层级
            None => self.push_nodes([init.map(Node::Expression)], frame),
        }
    }

    /// 函数符号：名字取声明里的标识符，没有则用 `fallback_name`；都没有就不占层级
    fn declare_function(
        &mut self,
        function: &'a Function<'a>,
        fallback_name: Option<&str>,
        frame: Frame,
    ) {
        let name = function
            .id
            .as_ref()
            .map(|id| id.name.as_str())
            .or(fallback_name);
        let inner = match name {
            Some(name) => self.emit(name.to_string(), KIND_FUNCTION, function.span, frame),
            None => frame,
        };
        self.push_function_body(function, inner);
    }

    /// 类符号：名字取声明里的标识符，没有则用 `fallback_name`；都没有就不占层级
    fn declare_class(
        &mut self,
        class: &'a Class<'a>,
        fallback_name: Option<&str>,
        span: Span,
        frame: Frame,
    ) {
        let name = class
            .id
            .as_ref()
            .map(|id| id.name.as_str())
            .or(fallback_name);
        let inner = match name {
            Some(name) => self.emit(
                name.to_string(),
                KIND_CLASS,
                decorated_span(span, &class.decorators),
                frame,
            ),
            None => frame,
        };
        self.push_nodes(
            [
                class
                    .heritage
                    .as_ref()
                    .map(|heritage| Node::Expression(&heritage.expression)),
                Some(Node::ClassElements(&class.body.body)),
            ],
            inner,
        );
        self.push_expressions(
            class
                .decorators
                .iter()
                .map(|decorator| &decorator.expression),
            inner,
        );
    }

    /// 接口符号与其成员。接口没有运行时代码，成员里不会再有符号
    fn declare_interface(&mut self, interface: &'a TSInterfaceDeclaration<'a>, frame: Frame) {
        let inner = self.emit(
            interface.id.name.as_str().to_string(),
            KIND_INTERFACE,
            interface.span,
            frame,
        );
        for member in &interface.body.body {
            match member {
                TSSignature::TSMethodSignature(method) => {
                    let name = match method.kind {
                        TSMethodSignatureKind::Method => key_name(&method.key, self.source),
                        TSMethodSignatureKind::Get => {
                            accessor_name(&method.key, "get", self.source)
                        }
                        TSMethodSignatureKind::Set => {
                            accessor_name(&method.key, "set", self.source)
                        }
                    };
                    self.emit(name, KIND_METHOD, member.span(), inner);
                }
                TSSignature::TSPropertySignature(property) => {
                    let name = key_name(&property.key, self.source);
                    self.emit(name, KIND_PROPERTY, property.span, inner);
                }
                // 索引签名、调用签名、构造签名没有名字
                TSSignature::TSIndexSignature(_)
                | TSSignature::TSCallSignatureDeclaration(_)
                | TSSignature::TSConstructSignatureDeclaration(_) => {}
            }
        }
    }

    fn visit_class_element(&mut self, element: &'a ClassElement<'a>, frame: Frame) {
        match element {
            ClassElement::MethodDefinition(method) => {
                let name = match method.kind {
                    MethodDefinitionKind::Constructor => "constructor".to_string(),
                    MethodDefinitionKind::Method => key_name(&method.key, self.source),
                    MethodDefinitionKind::Get => accessor_name(&method.key, "get", self.source),
                    MethodDefinitionKind::Set => accessor_name(&method.key, "set", self.source),
                };
                let inner = self.emit(
                    name,
                    KIND_METHOD,
                    decorated_span(method.span, &method.decorators),
                    frame,
                );
                self.push_function_body(&method.value, inner);
                self.push_expressions(
                    method
                        .decorators
                        .iter()
                        .map(|decorator| &decorator.expression),
                    inner,
                );
            }
            // 字段与自动访问器：初始化式里的符号挂到字段下
            ClassElement::PropertyDefinition(property) => {
                let name = key_name(&property.key, self.source);
                let inner = self.emit(name, KIND_PROPERTY, property.span, frame);
                self.push_nodes([property.value.as_ref().map(Node::Expression)], inner);
                self.push_expressions(
                    property
                        .decorators
                        .iter()
                        .map(|decorator| &decorator.expression),
                    inner,
                );
            }
            ClassElement::AccessorProperty(accessor) => {
                let name = key_name(&accessor.key, self.source);
                let inner = self.emit(name, KIND_PROPERTY, accessor.span, frame);
                self.push_nodes([accessor.value.as_ref().map(Node::Expression)], inner);
                self.push_expressions(
                    accessor
                        .decorators
                        .iter()
                        .map(|decorator| &decorator.expression),
                    inner,
                );
            }
            ClassElement::StaticBlock(block) => self.push_statements(&block.body, frame),
            ClassElement::TSIndexSignature(_) => {}
        }
    }

    fn visit_expression(&mut self, expression: &'a Expression<'a>, frame: Frame) {
        use Expression::*;
        match expression {
            // 没有子表达式的字面量与关键字
            BooleanLiteral(_) | NullLiteral(_) | NumericLiteral(_) | BigIntLiteral(_)
            | RegExpLiteral(_) | StringLiteral(_) | Identifier(_) | Super(_)
            | ThisExpression(_) | ImportMeta(_) | NewTarget(_) => {}
            TemplateLiteral(template) => self.push_expressions(template.expressions.iter(), frame),
            ArrayExpression(array) => {
                self.stack
                    .push((Node::ArrayElements(&array.elements), frame));
            }
            ArrowFunctionExpression(arrow) => self.stack.push((Node::Arrow(arrow), frame)),
            AssignmentExpression(assignment) => self.push_nodes(
                [
                    Some(Node::AssignmentTarget(&assignment.left)),
                    Some(Node::Expression(&assignment.right)),
                ],
                frame,
            ),
            AwaitExpression(awaited) => self.push_expression(&awaited.argument, frame),
            BinaryExpression(binary) => self.push_expressions([&binary.left, &binary.right], frame),
            CallExpression(call) => self.push_nodes(
                [
                    Some(Node::Expression(&call.callee)),
                    Some(Node::Arguments(&call.arguments)),
                ],
                frame,
            ),
            ChainExpression(chain) => {
                self.stack
                    .push((Node::ChainElement(&chain.expression), frame));
            }
            ClassExpression(class) => self.stack.push((Node::Class(class), frame)),
            ConditionalExpression(conditional) => self.push_expressions(
                [
                    &conditional.test,
                    &conditional.consequent,
                    &conditional.alternate,
                ],
                frame,
            ),
            FunctionExpression(function) => self.declare_function(function, None, frame),
            ImportExpression(dynamic_import) => self.push_nodes(
                [
                    Some(Node::Expression(&dynamic_import.source)),
                    dynamic_import.options.as_ref().map(Node::Expression),
                ],
                frame,
            ),
            LogicalExpression(logical) => {
                self.push_expressions([&logical.left, &logical.right], frame);
            }
            NewExpression(constructed) => self.push_nodes(
                [
                    Some(Node::Expression(&constructed.callee)),
                    Some(Node::Arguments(&constructed.arguments)),
                ],
                frame,
            ),
            ObjectExpression(object) => {
                self.stack
                    .push((Node::ObjectProperties(&object.properties), frame));
            }
            ParenthesizedExpression(parenthesized) => {
                self.push_expression(&parenthesized.expression, frame);
            }
            SequenceExpression(sequence) => {
                self.push_expressions(sequence.expressions.iter(), frame)
            }
            TaggedTemplateExpression(tagged) => self.push_expressions(
                std::iter::once(&tagged.tag).chain(tagged.quasi.expressions.iter()),
                frame,
            ),
            UnaryExpression(unary) => self.push_expression(&unary.argument, frame),
            UpdateExpression(update) => self.visit_simple_target(&update.argument, frame),
            YieldExpression(yielded) => {
                self.push_nodes([yielded.argument.as_ref().map(Node::Expression)], frame);
            }
            PrivateInExpression(private_in) => self.push_expression(&private_in.right, frame),
            JSXElement(element) => self.push_jsx(
                &element.opening_element.attributes,
                &element.children,
                frame,
            ),
            JSXFragment(fragment) => {
                self.stack
                    .push((Node::JsxChildren(&fragment.children), frame));
            }
            // 各变体的载荷是不同的类型，不能合并成一个分支
            TSAsExpression(wrapped) => self.push_expression(&wrapped.expression, frame),
            TSSatisfiesExpression(wrapped) => self.push_expression(&wrapped.expression, frame),
            TSTypeAssertion(wrapped) => self.push_expression(&wrapped.expression, frame),
            TSNonNullExpression(wrapped) => self.push_expression(&wrapped.expression, frame),
            TSInstantiationExpression(wrapped) => {
                self.push_expression(&wrapped.expression, frame);
            }
            V8IntrinsicExpression(intrinsic) => {
                self.stack
                    .push((Node::Arguments(&intrinsic.arguments), frame));
            }
            ComputedMemberExpression(member) => {
                self.push_expressions([&member.object, &member.expression], frame);
            }
            StaticMemberExpression(member) => self.push_expression(&member.object, frame),
            PrivateFieldExpression(member) => self.push_expression(&member.object, frame),
        }
    }

    fn visit_member(&mut self, member: &'a MemberExpression<'a>, frame: Frame) {
        match member {
            MemberExpression::ComputedMemberExpression(member) => {
                self.push_expressions([&member.object, &member.expression], frame);
            }
            MemberExpression::StaticMemberExpression(member) => {
                self.push_expression(&member.object, frame);
            }
            MemberExpression::PrivateFieldExpression(member) => {
                self.push_expression(&member.object, frame);
            }
        }
    }

    /// 赋值目标：只有成员访问与类型断言里还有表达式可走
    fn visit_simple_target(&mut self, target: &'a SimpleAssignmentTarget<'a>, frame: Frame) {
        use SimpleAssignmentTarget::*;
        match target {
            AssignmentTargetIdentifier(_) => {}
            TSAsExpression(wrapped) => self.push_expression(&wrapped.expression, frame),
            TSSatisfiesExpression(wrapped) => self.push_expression(&wrapped.expression, frame),
            TSTypeAssertion(wrapped) => self.push_expression(&wrapped.expression, frame),
            TSNonNullExpression(wrapped) => self.push_expression(&wrapped.expression, frame),
            other => {
                if let Some(member) = other.as_member_expression() {
                    self.visit_member(member, frame);
                }
            }
        }
    }

    fn push_jsx(
        &mut self,
        attributes: &'a [JSXAttributeItem<'a>],
        children: &'a [JSXChild<'a>],
        frame: Frame,
    ) {
        self.push_nodes(
            [
                Some(Node::JsxAttributes(attributes)),
                Some(Node::JsxChildren(children)),
            ],
            frame,
        );
    }

    fn push_arrow_body(&mut self, arrow: &'a ArrowFunctionExpression<'a>, frame: Frame) {
        match &arrow.body {
            ArrowFunctionBody::FunctionBody(body) => self.push_statements(&body.statements, frame),
            other => self.push_nodes([other.as_expression().map(Node::Expression)], frame),
        }
    }

    fn push_function_body(&mut self, function: &'a Function<'a>, frame: Frame) {
        // 没有函数体的只有重载签名与抽象方法
        if let Some(body) = &function.body {
            self.push_statements(&body.statements, frame);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// (名字, 种类, 父下标, 层级)
    type Shape = Vec<(String, String, Option<u32>, u32)>;

    fn shape_of(source: &str) -> Shape {
        shape_in("a.ts", source)
    }

    fn shape_in(file: &str, source: &str) -> Shape {
        let ParseOutcome::Ok(symbols) = parse_ts(file, source) else {
            panic!("{file} should parse:\n{source}");
        };
        symbols
            .iter()
            .map(|symbol| {
                (
                    symbol.name.clone(),
                    symbol.kind.clone(),
                    symbol.parent_index,
                    symbol.depth,
                )
            })
            .collect()
    }

    fn expect(rows: &[(&str, &str, Option<u32>, u32)]) -> Shape {
        rows.iter()
            .map(|(name, kind, parent, depth)| {
                (name.to_string(), kind.to_string(), *parent, *depth)
            })
            .collect()
    }

    fn symbols_of(source: &str) -> Vec<Symbol> {
        let ParseOutcome::Ok(symbols) = parse_ts("a.ts", source) else {
            panic!("source should parse:\n{source}");
        };
        symbols
    }

    const SAMPLE: &str = "import { EventEmitter } from 'node:events'

export interface Shape {
  id: number
  [key: string]: unknown
  area(): number
  get name(): string
}

export class Circle implements Shape {
  id = 0
  private radius: number
  static kind = 'circle'

  constructor(radius: number) {
    this.radius = radius
  }

  get diameter(): number {
    return this.radius * 2
  }

  set diameter(value: number) {
    this.radius = value / 2
  }

  area(): number {
    return Math.PI * this.radius ** 2
  }

  static describe(): string {
    return `circle`
  }
}

function standalone(input: string): string {
  function helper(value: number): string {
    return `${input}:${value}`
  }
  return helper(1)
}

export const arrow = (x: number): number => {
  const inner = (): number => x
  if (x > 0) {
    function nested(): number {
      return inner()
    }
    return nested()
  }
  return 0
}

const expression = function named(): void {}
const Wrapped = ((() => {}) as unknown) as () => void
const Klass = class {
  run(): void {}
}
";

    #[test]
    fn extracts_class_and_interface_members_under_their_owner() {
        assert_eq!(
            shape_of(SAMPLE),
            expect(&[
                ("Shape", "interface", None, 0),
                ("id", "property", Some(0), 1),
                ("area", "method", Some(0), 1),
                ("get name", "method", Some(0), 1),
                ("Circle", "class", None, 0),
                ("id", "property", Some(4), 1),
                ("radius", "property", Some(4), 1),
                ("kind", "property", Some(4), 1),
                ("constructor", "method", Some(4), 1),
                ("get diameter", "method", Some(4), 1),
                ("set diameter", "method", Some(4), 1),
                ("area", "method", Some(4), 1),
                ("describe", "method", Some(4), 1),
                ("standalone", "function", None, 0),
                ("helper", "function", Some(13), 1),
                ("arrow", "function", None, 0),
                ("inner", "function", Some(15), 1),
                ("nested", "function", Some(15), 1),
                ("expression", "function", None, 0),
                ("Wrapped", "function", None, 0),
                ("Klass", "class", None, 0),
                ("run", "method", Some(20), 1),
            ])
        );
    }

    #[test]

    fn line_ranges_follow_the_source_lines() {
        let symbols = symbols_of(SAMPLE);
        let lines = |name: &str, kind: &str| {
            let symbol = symbols
                .iter()
                .find(|symbol| symbol.name == name && symbol.kind == kind)
                .unwrap_or_else(|| panic!("{kind} {name} should be listed"));
            (symbol.start_line, symbol.end_line)
        };

        assert_eq!(lines("Shape", "interface"), (3, 8));
        assert_eq!(lines("Circle", "class"), (10, 34));
        assert_eq!(lines("constructor", "method"), (15, 17));
        assert_eq!(lines("helper", "function"), (37, 39));
        // 箭头函数常量从变量名起、到函数体结束
        assert_eq!(lines("arrow", "function"), (43, 52));
        assert_eq!(lines("Wrapped", "function"), (55, 55));
        assert_eq!(lines("Klass", "class"), (56, 58));
        assert_eq!(lines("run", "method"), (57, 57));
    }

    #[test]
    fn crlf_line_endings_count_as_one_line_break() {
        let symbols = symbols_of("class A {\r\n  run(): void {}\r\n}\r\n");
        assert_eq!((symbols[0].start_line, symbols[0].end_line), (1, 3));
        assert_eq!((symbols[1].start_line, symbols[1].end_line), (2, 2));
    }

    #[test]
    fn same_named_methods_in_sibling_classes_stay_with_their_own_class() {
        let source = "class Alpha {
  run(): string {
    return 'alpha'
  }
}
class Beta {
  run(): string {
    return 'beta'
  }
}
";
        assert_eq!(
            shape_of(source),
            expect(&[
                ("Alpha", "class", None, 0),
                ("run", "method", Some(0), 1),
                ("Beta", "class", None, 0),
                ("run", "method", Some(2), 1),
            ])
        );
    }

    #[test]
    fn nested_declarations_attach_to_the_nearest_enclosing_symbol() {
        // 控制流、try、switch、回调实参都不占层级
        let source = "function outer(): void {
  if (true) {
    const inBranch = (): void => {
      function deeper(): void {}
    }
  }
  try {
    call(function handler(): void {
      function insideHandler(): void {}
    })
  } catch {
    class Recovered {
      reset(): void {}
    }
  }
  switch (1) {
    default: {
      const inCase = (): void => {}
    }
  }
}
";
        assert_eq!(
            shape_of(source),
            expect(&[
                ("outer", "function", None, 0),
                ("inBranch", "function", Some(0), 1),
                ("deeper", "function", Some(1), 2),
                ("handler", "function", Some(0), 1),
                ("insideHandler", "function", Some(3), 2),
                ("Recovered", "class", Some(0), 1),
                ("reset", "method", Some(5), 2),
                ("inCase", "function", Some(0), 1),
            ])
        );
    }

    #[test]
    fn default_exports_without_a_name_get_a_placeholder() {
        assert_eq!(
            shape_of("export default class {\n  render(): void {}\n}\n"),
            expect(&[
                ("(default)", "class", None, 0),
                ("render", "method", Some(0), 1),
            ])
        );
        assert_eq!(
            shape_of("export default function () {}\n"),
            expect(&[("(default)", "function", None, 0)])
        );
        // 有名字就用源码里的名字
        assert_eq!(
            shape_of("export default function named(): void {}\n"),
            expect(&[("named", "function", None, 0)])
        );
    }

    #[test]
    fn declarations_without_navigation_value_are_not_listed() {
        let source = "enum Color {
  Red,
  Green,
}

type Pair = [number, number]

namespace Limits {
  export function cap(): number {
    return 100
  }
}

const total = 1 + 2

const config = {
  debug: false,
  run(): void {},
}

obj.method = function () {
  function rebound(): void {}
}
";
        assert_eq!(
            shape_of(source),
            expect(&[
                ("cap", "function", None, 0),
                ("rebound", "function", None, 0),
            ])
        );
    }

    #[test]
    fn member_names_render_readably() {
        let source = "class Keys {
  'data-id': number = 1
  42(): void {}
  [Symbol.iterator](): Iterator<number> {
    return [][Symbol.iterator]()
  }
  #secret(): void {}
  static build(): Keys {
    return new Keys()
  }
}
";
        assert_eq!(
            shape_of(source),
            expect(&[
                ("Keys", "class", None, 0),
                ("data-id", "property", Some(0), 1),
                ("42", "method", Some(0), 1),
                ("[Symbol.iterator]", "method", Some(0), 1),
                ("#secret", "method", Some(0), 1),
                ("build", "method", Some(0), 1),
            ])
        );
    }

    #[test]
    fn field_initializers_nest_under_the_field() {
        let source = "class Button {
  handleClick = () => {
    const reset = (): void => {}
  }
  state = { count: 0 }
}
";
        assert_eq!(
            shape_of(source),
            expect(&[
                ("Button", "class", None, 0),
                ("handleClick", "property", Some(0), 1),
                ("reset", "function", Some(1), 2),
                ("state", "property", Some(0), 1),
            ])
        );
    }

    #[test]
    fn jsx_files_are_walked() {
        let source = "import React from 'react'

export function Card({ title }: { title: string }) {
  const helper = (): string => title.trim()
  return (
    <section
      onClick={() => {
        function reset(): void {}
        return reset()
      }}
    >
      {items.map((item) => (
        <Item key={item.id} onPick={() => item.select()} />
      ))}
    </section>
  )
}
";
        assert_eq!(
            shape_in("Card.tsx", source),
            expect(&[
                ("Card", "function", None, 0),
                ("helper", "function", Some(0), 1),
                ("reset", "function", Some(0), 1),
            ])
        );
    }

    #[test]
    fn javascript_files_parse_as_plain_scripts() {
        let source = "const { exec } = require('child_process')

function run(cmd) {
  var noop = function () {}
}

module.exports = { run }
";
        // 解构声明与 `module.exports` 赋值不产生符号；`var x = function () {}` 按函数算
        assert_eq!(
            shape_in("scripts/run.js", source),
            expect(&[
                ("run", "function", None, 0),
                ("noop", "function", Some(0), 1),
            ])
        );
    }

    #[test]
    fn syntax_errors_are_reported_as_failure_not_as_an_empty_outline() {
        // 意外的 token 让解析器整棵放弃：必须显性报失败，不能当成「没有符号」
        let broken = "function before(): void {}\nconst broken = ;\nfunction after(): void {}\n";
        assert!(matches!(parse_ts("a.ts", broken), ParseOutcome::Failed));

        // 未解决的合并冲突标记同样致命——agent 改出冲突的文件是真实场景
        let conflicted = "function before(): void {}\n<<<<<<< HEAD\nfunction mine(): void {}\n=======\nfunction theirs(): void {}\n>>>>>>> feature\n";
        assert!(matches!(parse_ts("a.ts", conflicted), ParseOutcome::Failed));

        // 不影响结构的词法层问题不阻断：已解析的符号照常给出
        let unterminated_comment = "function before(): void {}\n/* never closed\n";
        assert_eq!(
            shape_of(unterminated_comment),
            expect(&[("before", "function", None, 0)])
        );
    }

    #[test]
    fn jsx_is_allowed_in_javascript_files() {
        let component = "export function Card() {\n  return <div onClick={() => {}} />\n}\n";
        assert_eq!(
            shape_in("Card.js", component),
            expect(&[("Card", "function", None, 0)])
        );

        // `.ts` 不开 JSX：泛型箭头函数按类型参数解析
        let generic = "export const identity = <T>(value: T): T => value\n";
        assert_eq!(
            shape_in("identity.ts", generic),
            expect(&[("identity", "function", None, 0)])
        );
    }

    #[test]
    fn decorators_are_part_of_the_decorated_span() {
        let source = "@Component({
  name: 'x',
})
export class Decorated {
  @observable
  label = ''

  run(): void {}
}
";
        assert_eq!(
            shape_of(source),
            expect(&[
                ("Decorated", "class", None, 0),
                ("label", "property", Some(0), 1),
                ("run", "method", Some(0), 1),
            ])
        );
        let symbols = symbols_of(source);
        // 类从第一行装饰器起、到右花括号止；字段从它自己的装饰器起
        assert_eq!((symbols[0].start_line, symbols[0].end_line), (1, 9));
        assert_eq!((symbols[1].start_line, symbols[1].end_line), (5, 6));
        assert_eq!((symbols[2].start_line, symbols[2].end_line), (8, 8));
    }

    #[test]
    fn unknown_extensions_are_reported_as_failure() {
        assert!(matches!(
            parse_ts("a.vue", "export default {}"),
            ParseOutcome::Failed
        ));
    }

    #[test]
    fn deep_expressions_are_walked_without_recursing() {
        // 两万项的 `+` 链是两万层深的左嵌套二元表达式；递归遍历会在这里爆 wasm 栈
        let mut chain = String::from("const deep = 0");
        for term in 1..20_000 {
            chain.push_str(&format!(" + {term}"));
        }
        chain.push_str(" + (function () { function hidden(): void {} })()\n");
        chain.push_str("function after(): void {}\n");
        assert_eq!(
            shape_of(&chain),
            expect(&[
                ("hidden", "function", None, 0),
                ("after", "function", None, 0),
            ]),
            "要能走到长链的最深处"
        );
    }

    #[test]
    fn caps_symbol_count_without_dangling_parents() {
        let classes = MAX_SYMBOLS / 2 + 25;
        let source: String = (0..classes)
            .map(|index| format!("class C{index} {{\n  run(): void {{}}\n}}\n"))
            .collect();
        let symbols = symbols_of(&source);
        assert_eq!(symbols.len(), MAX_SYMBOLS + 1);
        for (index, symbol) in symbols.iter().enumerate() {
            match symbol.kind.as_str() {
                KIND_CLASS => assert_eq!(symbol.parent_index, None),
                // 成员必须指向更早的类，且那个类确实存在
                _ => {
                    let parent = symbol.parent_index.expect("方法挂在类下");
                    assert!(parent < index as u32, "父下标必须指向更早的符号");
                    assert_eq!(symbols[parent as usize].kind, KIND_CLASS);
                }
            }
        }
    }

    #[test]
    fn empty_and_literal_only_sources_have_no_symbols() {
        assert!(symbols_of("").is_empty());
        assert!(symbols_of("// just a comment\nexport const answer = 42\n").is_empty());
    }
}
