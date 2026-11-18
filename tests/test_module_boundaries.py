import ast
from pathlib import Path

MODULES = Path(__file__).parents[1] / "app" / "modules"


def _imports_under(path: Path, package: str) -> set[str]:
    found: set[str] = set()
    for source in path.rglob("*.py"):
        tree = ast.parse(source.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                found.update(alias.name for alias in node.names)
            elif isinstance(node, ast.ImportFrom):
                if node.level:
                    prefix = package.split(".")[:len(package.split(".")) - node.level + 1]
                    target = ".".join(prefix + (node.module or "").split(".") if node.module else prefix)
                    found.add(target)
                    if not node.module:
                        found.update(f"{target}.{alias.name}" for alias in node.names)
                elif node.module:
                    found.add(node.module)
    return found


def test_broiler_and_layer_modules_do_not_import_each_other() -> None:
    broiler_imports = _imports_under(MODULES / "broiler", "app.modules.broiler")
    layer_imports = _imports_under(MODULES / "layer", "app.modules.layer")
    assert not any(name.startswith("app.modules.layer") for name in broiler_imports)
    assert not any(name.startswith("app.modules.broiler") for name in layer_imports)
