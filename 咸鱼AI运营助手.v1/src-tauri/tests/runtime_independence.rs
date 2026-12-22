use std::{fs, path::Path};

fn source_files(root: &Path, files: &mut Vec<std::path::PathBuf>) {
    for entry in fs::read_dir(root).expect("runtime source directory must be readable") {
        let path = entry.expect("runtime source entry must be readable").path();
        if path.is_dir() {
            source_files(&path, files);
        } else if matches!(
            path.extension().and_then(|value| value.to_str()),
            Some("rs" | "ts" | "tsx")
        ) {
            files.push(path);
        }
    }
}

#[test]
fn production_runtime_has_no_image_skill_or_secret_file_dependency() {
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
    let roots = [manifest.join("src"), manifest.join("../src")];
    let forbidden = [
        ".agents/skills/image2-api",
        ".agents\\skills\\image2-api",
        ".codex/secrets/image2-api.env",
        ".codex\\secrets\\image2-api.env",
        "generate_image.py",
    ];

    let mut files = Vec::new();
    for root in roots {
        source_files(&root, &mut files);
    }
    for path in files {
        let source = fs::read_to_string(&path).expect("runtime source must be UTF-8");
        for value in forbidden {
            assert!(
                !source.contains(value),
                "runtime source {} contains forbidden dependency {value}",
                path.display()
            );
        }
    }
}
