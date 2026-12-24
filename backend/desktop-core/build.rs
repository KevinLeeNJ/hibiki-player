// The literal arms of `match method` are the registry. Keep routing and the web
// bridge in sync without linking the frontend or running Node in a native build.
use std::{collections::BTreeSet, env, fs, path::PathBuf};
use syn::{visit::Visit, Expr, ExprMatch, Item, Lit, Pat};

#[derive(Default)]
struct Methods(Vec<String>);

impl Methods {
    fn collect(&mut self, pat: &Pat) {
        match pat {
            Pat::Or(or) => or.cases.iter().for_each(|p| self.collect(p)),
            Pat::Lit(lit) => match &lit.lit {
                Lit::Str(name) => self.0.push(name.value()),
                _ => panic!("RPC method must be a string"),
            },
            _ => panic!("Expected a literal RPC method or a wildcard"),
        }
    }
}

impl<'ast> Visit<'ast> for Methods {
    // Only dispatchers in the selected module contribute public RPC names.
    fn visit_item_mod(&mut self, _: &'ast syn::ItemMod) {}

    fn visit_expr_match(&mut self, expr: &'ast ExprMatch) {
        if matches!(&*expr.expr, Expr::Path(p) if p.path.is_ident("method")) {
            for arm in &expr.arms {
                if !matches!(arm.pat, Pat::Wild(_)) {
                    assert!(
                        arm.guard.is_none() && arm.attrs.is_empty(),
                        "RPC names must be unconditional"
                    );
                    self.collect(&arm.pat);
                }
            }
        }
    }
}

fn read(path: &str) -> syn::File {
    println!("cargo:rerun-if-changed={path}");
    syn::parse_file(&fs::read_to_string(path).unwrap()).unwrap()
}

fn write(file: &str, source: String) {
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join(file),
        source,
    )
    .unwrap();
}

fn service_arms() -> (String, Vec<String>) {
    let mut arms = String::new();
    let mut names = Vec::new();
    for item in read("src/services/mod.rs").items {
        let Item::Mod(module) = item else { continue };
        let module = module.ident.to_string();
        if !module.starts_with("handlers_") {
            continue;
        }
        let file_path = format!("src/services/{module}.rs");
        let path = if std::path::Path::new(&file_path).exists() {
            file_path
        } else {
            format!("src/services/{module}/mod.rs")
        };
        for item in read(&path).items {
            let Item::Fn(f) = item else { continue };
            if matches!(f.vis, syn::Visibility::Inherited) {
                continue;
            }
            let mut methods = Methods::default();
            methods.visit_block(&f.block);
            if methods.0.is_empty() {
                continue;
            }
            assert!(
                !f.attrs.iter().any(|a| a.path().is_ident("cfg")),
                "RPC handlers must be unconditional"
            );
            let pattern = methods
                .0
                .iter()
                .map(|m| format!("{m:?}"))
                .collect::<Vec<_>>()
                .join(" | ");
            let handler = f.sig.ident;
            let wait = if f.sig.asyncness.is_some() {
                ".await"
            } else {
                ""
            };
            arms.push_str(&format!(
                "{pattern} => {module}::{handler}(hub, method, params){wait},\n"
            ));
            names.extend(methods.0);
        }
    }
    (arms, names)
}

fn services(all: &mut Vec<String>) {
    let (arms, names) = service_arms();
    assert!(!names.is_empty(), "Missing service methods");
    write(
        "services.rs",
        format!(
            r#"
        pub const METHODS: &[&str] = &{names:?};
        async fn dispatch_service(hub: &Arc<ServiceHub>, method: &str, params: Option<Value>) -> SvcRes {{
            match method {{
                {arms}
                _ => Err(("UNSUPPORTED_METHOD", "Unsupported method".into())),
            }}
        }}
    "#
        ),
    );
    all.extend(names);
}

fn main() {
    let mut all = Vec::new();
    services(&mut all);
    for (module, output) in [
        ("protocol_audio", "audio.rs"),
        ("storage", "storage.rs"),
        ("protocol", ""),
    ] {
        let mut methods = Methods::default();
        methods.visit_file(&read(&format!("src/{module}.rs")));
        assert!(!methods.0.is_empty(), "Missing RPC methods in {module}");
        if !output.is_empty() {
            write(
                output,
                format!("pub const METHODS: &[&str] = &{:?};", methods.0),
            );
        }
        all.extend(methods.0);
    }
    let mut unique = BTreeSet::new();
    for name in all {
        assert!(unique.insert(name.clone()), "Duplicate RPC method {name}");
    }
    write("rpc.txt", unique.into_iter().collect::<Vec<_>>().join("\n"));
}
