#!/usr/bin/env python3
"""
Deterministic, zero-dependency ESM -> browser namespace bundler for Ollamax.
Supports the strict module dialect enforced by guard_architecture.py:
  - Named imports only:    import { a, b as c } from './relative.mjs';
  - Single-binding exports: export function / export async function / export class / export const NAME ...
  - Relative .mjs specifiers inside the same bundle root set only (no bare packages, no import.meta).
Each source module executes once inside its own IIFE in topological order (acyclicity enforced),
giving true ESM singleton & module-isolation semantics in a classic inline <script>.
"""
import os
import re

IMPORT_RE = re.compile(r'^import\s*\{([^}]+)\}\s*from\s*[\'"]([^\'"]+)[\'"]\s*;?\s*$', re.M)
IMPORT_FORBIDDEN_RE = re.compile(r'^\s*import\s+[^\(]', re.M)
EXPORT_DECL_RE = re.compile(r'^export\s+(async\s+function|function|class|const)\s+([A-Za-z_$][\w$]*)', re.M)
EXPORT_STRIP_RE = re.compile(r'^export\s+(async\s+function|function|class|const)\s+', re.M)
EXPORT_OTHER_RE = re.compile(r'^\s*export\s+(default|\{|\*)', re.M)
CONST_MULTI_RE = re.compile(r'^export\s+const\s+[A-Za-z_$][\w$]*\s*=[^;]*,', re.M)


class BundleError(Exception):
    pass


def _parse_module(path, allowed_root):
    real = os.path.realpath(path)
    if not real.startswith(os.path.realpath(allowed_root) + os.sep):
        raise BundleError(f'Module outside allowed src root: {path}')
    if not os.path.isfile(real):
        raise BundleError(f'Module not found: {path}')
    src = open(real, encoding='utf-8').read()

    if 'import.meta' in src:
        raise BundleError(f'import.meta is forbidden in classic-script modules: {path}')
    without_named_imports = IMPORT_RE.sub('', src)
    if IMPORT_FORBIDDEN_RE.search(without_named_imports):
        raise BundleError(f'Only named imports `import {{ ... }} from "...mjs"` allowed: {path}')
    if EXPORT_OTHER_RE.search(src):
        raise BundleError(f'Only named function/class/const exports allowed: {path}')
    for line in src.splitlines():
        if line.lstrip().startswith('export ') and not EXPORT_DECL_RE.match(line):
            raise BundleError(f'Unsupported export syntax in {path}: {line.strip()[:80]}')

    deps = []
    for m in IMPORT_RE.finditer(src):
        names_raw, spec = m.group(1).strip(), m.group(2).strip()
        if not spec.startswith('./') and not spec.startswith('../'):
            raise BundleError(f'Bare package import not allowed in src modules: {spec} ({path})')
        dep_path = os.path.normpath(os.path.join(os.path.dirname(real), spec))
        bindings = []
        for part in names_raw.split(','):
            part = part.strip()
            if not part:
                continue
            if ' as ' in part:
                imp, loc = [x.strip() for x in part.split(' as ', 1)]
            else:
                imp = loc = part
            bindings.append((imp, loc))
        deps.append((dep_path, spec, bindings))

    # Find import spans to remove
    stripped = IMPORT_RE.sub('', src)
    exported = [m.group(2) for m in EXPORT_DECL_RE.finditer(stripped)]
    if not exported:
        raise BundleError(f'Module exports nothing (forgot export keyword?): {path}')
    if len(exported) != len(set(exported)):
        raise BundleError(f'Duplicate export names in {path}')
    stripped = EXPORT_STRIP_RE.sub(r'\1 ', stripped)
    return {
        'path': real,
        'key': os.path.relpath(real, os.path.realpath(allowed_root)).replace(os.sep, '/'),
        'deps': deps,
        'exported': exported,
        'body': stripped.strip('\n'),
    }


def bundle_esm(entry_paths, namespace_name, allowed_root):
    """Bundle relative-import closure of entry_paths into an IIFE attaching `window.<namespace_name>`."""
    graph = {}
    order = []
    visiting = set()

    def visit(path):
        real = os.path.realpath(path)
        if real in order_map:
            return
        if real in visiting:
            raise BundleError(f'Circular dependency detected at {path}')
        visiting.add(real)
        mod = _parse_module(real, allowed_root)
        graph[real] = mod
        for dep_path, spec, _ in mod['deps']:
            visit(dep_path)
        visiting.remove(real)
        order_map[real] = mod
        order.append(mod)

    order_map = {}
    for ep in entry_paths:
        visit(ep)

    keys = {}
    for mod in order:
        key = mod['key']
        if key in keys and keys[key] != mod['path']:
            raise BundleError(f'Module key collision: {key}')
        keys[key] = mod['path']

    out = []
    out.append('(function () {')
    out.append("  'use strict';")
    out.append(f'  if (typeof window === "undefined") return;')
    out.append('  var __nsReg = Object.create(null);')
    out.append('  function __req(k) { if (!__nsReg[k]) throw new Error("Missing bundled module: " + k); return __nsReg[k]; }')
    for mod in order:
        out.append(f'  // ---- module: {mod["key"]} ----')
        out.append(f'  __nsReg[{_jsstr(mod["key"])}] = (function () {{')
        for dep_path, _, bindings in mod['deps']:
            dep_key = os.path.relpath(os.path.realpath(dep_path), os.path.realpath(allowed_root)).replace(os.sep, '/')
            decls = [f'{loc} = __m.{imp}' for imp, loc in bindings]
            joined = ', '.join(decls)
            if joined:
                out.append(f'    var __m = __req({_jsstr(dep_key)}); var {joined};')
        out.append('    ' + mod['body'].replace('\n', '\n    '))
        ret_obj = ', '.join(f'{name}: {name}' for name in mod['exported'])
        out.append(f'    return {{ {ret_obj} }};')
        out.append('  })();')

    ns_exports = []
    seen = {}
    for mod in order:
        for name in mod['exported']:
            if name in seen and seen[name] != mod['key']:
                raise BundleError(f'Namespace {namespace_name} export collision on "{name}" between {seen[name]} and {mod["key"]}')
            seen[name] = mod['key']
            ns_exports.append((name, mod['key']))

    out.append(f'  window.{namespace_name} = {{')
    for idx, (name, key) in enumerate(ns_exports):
        comma = ',' if idx < len(ns_exports) - 1 else ''
        out.append(f'    {name}: __req({_jsstr(key)}).{name}{comma}')
    out.append('  };')
    out.append('})();')
    return '\n'.join(out)


def _jsstr(s):
    import json
    return json.dumps(s, ensure_ascii=False)
