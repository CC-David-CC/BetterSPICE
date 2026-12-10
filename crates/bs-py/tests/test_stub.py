"""The stub check: ``betterspice.pyi`` must declare what the extension module exposes.

The stub is parsed with ``ast`` (no mypy, no network): every top-level class/function/assignment must exist on the
runtime module, every declared class member must exist on the runtime class, and every public runtime member must be
declared. The four fields of ``BspiceError`` are set on the exception *instance* (like the class's own attributes
cannot be), so their presence is checked on a raised error in ``test_errors.py``; here the stub must still declare
them and ``BspiceError`` must be an exception class.
"""

import ast
import unittest

import betterspice as bs
import config


def class_members(node: ast.ClassDef):
    """The names a stub class declares: methods, annotated fields and plain assignments."""
    names = set()
    for item in node.body:
        if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
            names.add(item.name)
        elif isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name):
            names.add(item.target.id)
        elif isinstance(item, ast.Assign):
            for target in item.targets:
                if isinstance(target, ast.Name):
                    names.add(target.id)
    return names


class StubTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.path = config.stub_file()
        cls.tree = ast.parse(cls.path.read_text(encoding="utf-8"), filename=str(cls.path))
        cls.classes = {n.name: n for n in cls.tree.body if isinstance(n, ast.ClassDef)}
        cls.functions = {n.name for n in cls.tree.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
        cls.assigns = {
            n.target.id
            for n in cls.tree.body
            if isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name)
        } | {
            t.id
            for n in cls.tree.body
            if isinstance(n, ast.Assign)
            for t in n.targets
            if isinstance(t, ast.Name)
        }

    def test_module_members_exist(self):
        self.assertTrue(self.assigns, "the stub declares no module-level attributes")
        for name in sorted(set(self.classes) | self.functions | self.assigns):
            self.assertTrue(hasattr(bs, name), f"the stub declares {name}, the module has no such name")
        self.assertIn("__version__", self.assigns)
        self.assertIsInstance(bs.__version__, str)

    def test_classes_are_classes(self):
        self.assertTrue(self.classes, "the stub declares no classes")
        for name in sorted(self.classes):
            self.assertIsInstance(getattr(bs, name), type, name)
        self.assertTrue(issubclass(bs.BspiceError, Exception))

    def test_class_members_exist(self):
        for name, node in sorted(self.classes.items()):
            runtime = getattr(bs, name)
            declared = class_members(node)
            self.assertTrue(declared, f"the stub declares nothing for {name}")
            if name == "BspiceError":
                self.assertTrue({"code", "message", "fix", "diags"} <= declared)
                continue
            for member in sorted(declared):
                self.assertTrue(hasattr(runtime, member), f"{name}.{member} is in the stub but not on the module")

    def test_every_public_runtime_member_is_declared(self):
        module_names = self.classes.keys() | self.functions | self.assigns
        for name in dir(bs):
            if name.startswith("_"):
                continue
            self.assertIn(name, module_names, f"the module exposes {name}, the stub does not declare it")
        for name, node in sorted(self.classes.items()):
            runtime = getattr(bs, name)
            declared = class_members(node)
            if name == "BspiceError":
                # inherited exception members (args, with_traceback, ...) are not this class's API
                continue
            for member in dir(runtime):
                if member.startswith("_"):
                    continue
                self.assertIn(member, declared, f"{name}.{member} exists at runtime, the stub does not declare it")


if __name__ == "__main__":
    unittest.main()
