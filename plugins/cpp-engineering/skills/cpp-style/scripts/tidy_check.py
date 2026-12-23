#!/usr/bin/env python3
"""Run clang-tidy over a C++ project's own translation units: read-only, and never a false pass.

Part of the cpp-style skill (cpp-engineering plugin). Standard library only, Python 3.10+.

    python3 tidy_check.py -p BUILD_DIR --source-dir src [--source-dir include] [--root DIR]
                          [--file PATH ...] [--clang-tidy PATH] [--config-file FILE]
                          [--errors GLOBS] [--jobs N] [--timeout SECONDS]
    python3 tidy_check.py --self-test [--e2e] [--clang-tidy PATH]

--source-dir is relative to --root (default: the current directory); every other path is taken as
given. Exit codes:

    0  the check ran completely and found no violation
    1  the check ran completely and found violations
    2  the check could not be run correctly: no usable compile database, a requested file it cannot
       analyse, an empty selection, no configuration or an invalid one, no enabled or no mandatory
       check, a compiler error, a response file the build has not written yet, a missing or failing
       clang-tidy, an output line it cannot account for, an internal error. 2 wins over 1 whatever
       the order in which the runs finish, and the violations found in the part that ran are still
       printed. A 2 is never a pass.

Why it works the way it does (measured on LLVM 18.1.3):
- The translation units are the compile_commands.json entries whose file lies in one of the
  project's own source directories, never in the build directory. clang-tidy always reports the
  main file of a translation unit, whatever the header filter says, so a third-party .cpp in the
  database is excluded here, not filtered later.
- clang-tidy names a header by the path it opened it through. With relative -I paths in the
  database (meson writes them) that path is relative to the build directory, and a header filter
  anchored to the absolute project root hides the project's own headers. So clang-tidy runs with
  --header-filter=.* and this script decides what belongs to the project by the real path of each
  diagnostic, resolved against the translation unit's directory. System headers stay out, as
  clang-tidy's default has it.
- A .clang-tidy that does not parse is skipped by clang-tidy, which then runs its default checks
  and exits 0; --verify-config prints the parse error and still ends with "No config errors
  detected." and exit 0. The script reads that output, and it lists the enabled checks.
- Without a .clang-tidy (or --config-file) clang-tidy runs its own default checks; nobody chose
  them, so that is not a check of the project's rules either.
- A file missing from the database gets guessed flags and can pass silently; a missing file and a
  compiler error both exit 1, like a warning promoted to an error. The script tells them apart.
- clang-tidy rejects the WHOLE database for one bad entry (no "command" or "arguments", "arguments"
  not a list, an unknown key, a missing "directory"), prints "Running without flags." and goes on
  without the build's flags: a file that compiles without them passes with exit 0. An empty
  "directory" crashed it (exit 134); an "arguments" list without the compiler first made it take the
  first flag for the compiler and drop it. So every entry is checked here before clang-tidy runs, and
  a run that still reports a database it could not load is not a check.
- A "command" is split as clang does on this platform (Windows rules on Windows, else POSIX shell
  quoting), only to read it; it is never run. An "@file" argument is a response file, relative to
  the entry's "directory". CMake 3.28 and newer scan C++20 sources for modules (policy CMP0155) and
  put "@<object>.modmap" into the command; the file appears only when the target is built, and
  before that clang-tidy reports "no such file or directory". The script names the missing file and
  says to build first.
- clang-tidy 18 quotes the source line under a diagnostic as "  12 | <code>", so a message is
  recognised by its place in a line, never by a substring that a quoted line could contain. A
  diagnostic header without a check name ("<file>:2:6: error: Unexpected token" from a nested
  .clang-tidy that does not parse, with exit 0) is a check that did not run as configured.
- "clang-diagnostic-error" and a compiler warning that the compile command made an error (-Werror)
  are compiler errors; a warning that the project's WarningsAsErrors raised keeps its check name and
  ",-warnings-as-errors", and clang-tidy then prints no "Error while processing".
- It never passes --fix, --fix-errors, --fix-notes or --export-fixes, it writes no file outside the
  temporary directory of --self-test, it runs no shell, and it installs nothing.
"""

import argparse
import concurrent.futures
import fnmatch
import hashlib
import io
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
import traceback
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import TextIO

EXIT_PASS = 0
EXIT_VIOLATIONS = 1
EXIT_NOT_CHECKED = 2

REFERENCE_LLVM = 18
DEFAULT_ERRORS = "*,-clang-diagnostic-*"
SOURCE_EXTENSIONS = (".cc", ".cpp", ".cxx", ".c++")
HEADER_EXTENSIONS = (".h", ".hh", ".hpp", ".hxx", ".h++", ".inl", ".ipp", ".tpp")
# Options that make clang-tidy write files. The script never passes them; run_process() refuses them.
WRITING_OPTIONS = ("--fix", "--fix-errors", "--fix-notes", "--export-fixes")

# A diagnostic header: an optional location, the level, the message and an optional [check] tag.
DIAGNOSTIC = re.compile(
    r"^(?:(?P<path>.+?):(?P<line>\d+):(?P<col>\d+): )?(?P<level>warning|error|fatal error|note): "
    r"(?P<message>.*?)(?: \[(?P<check>[^\[\]\s]+)\])?$"
)
# clang 17 and newer quote the source line, the caret and a fix-it behind a "  12 | " gutter.
QUOTED_SOURCE = re.compile(r"^\s*\d*\s\|")
# clang-tidy's own messages, each at the start of a line of its own.
TOOL_FAILURE = re.compile(
    r"^(?:Error while processing |Found compiler error|Error parsing |"
    r"Error while trying to load a compilation database|Running without flags|json-compilation-database: )"
)
# Problems in the output of --verify-config and --list-checks, which quote no source code.
CONFIG_PROBLEM = re.compile(
    r"^(?:Error parsing |.+: (?:warning|error): .*\[-verify-config\]$|.+:\d+:\d+: (?:fatal )?error: )"
)
DATABASE_NOT_LOADED = re.compile(r"^(?:Error while trying to load a compilation database|Running without flags)")
ENTRY_KEYS = ("directory", "file", "command", "arguments", "output")
INCLUDE_LINE = re.compile(r'^\s*#\s*include\s*[<"]([^>"]+)[>"]')
LLVM_VERSION = re.compile(r"LLVM version (\d+)\.(\d+)\.(\d+)")


class NotChecked(Exception):
    """The check cannot be run correctly; the message says why."""


@dataclass
class RunResult:
    returncode: int
    output: str
    timed_out: bool = False


Runner = Callable[[Sequence[str], str, float | None], RunResult]


def run_process(argv: Sequence[str], cwd: str, timeout: float | None) -> RunResult:
    """Run one command without a shell; stdout and stderr together."""
    for arg in argv:
        if arg.split("=", 1)[0] in WRITING_OPTIONS:
            raise ValueError(f"refusing an option that writes files: {arg}")
    try:
        # A list and no shell; the executable is the clang-tidy the caller named, found on PATH.
        done = subprocess.run(  # noqa: S603
            list(argv),
            cwd=cwd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        partial = exc.output
        if isinstance(partial, bytes):
            partial = partial.decode("utf-8", "replace")
        return RunResult(-1, partial or "", timed_out=True)
    except OSError as exc:
        return RunResult(-1, f"cannot run {argv[0]}: {exc}")
    return RunResult(done.returncode, done.stdout or "")


# --- check globs, with clang-tidy's rule: the last glob that matches decides ---------------------

def parse_globs(text: str) -> list[tuple[bool, str]]:
    globs = []
    for raw in text.split(","):
        item = raw.strip()
        if not item:
            continue
        positive = not item.startswith("-")
        globs.append((positive, item.lstrip("-").strip()))
    return globs


def glob_matches(globs: list[tuple[bool, str]], name: str) -> bool:
    result = False
    for positive, pattern in globs:
        if fnmatch.fnmatchcase(name, pattern):
            result = positive
    return result


# --- paths ----------------------------------------------------------------------------------------

def real(path: str) -> str:
    return os.path.normcase(os.path.realpath(path))


def under(path: str, directory: str) -> bool:
    return path == directory or path.startswith(directory.rstrip(os.sep) + os.sep)


@dataclass(frozen=True)
class Command:
    directory: str  # real path of the directory the compile command runs in
    argv: tuple[str, ...]  # the command as clang reads it; never run


@dataclass(frozen=True)
class Unit:
    path: str  # real path of the source file
    directory: str  # real path of the directory its first compile command runs in
    # Every distinct compile command the database has for the file: clang-tidy analyses it once per command.
    commands: tuple[Command, ...] = ()


@dataclass
class Project:
    root: str
    own_dirs: list[str]
    build_dir: str  # the directory that holds compile_commands.json
    units: list[Unit]  # every file of the database, first entry per file

    def is_own(self, path: str) -> bool:
        return any(under(path, d) for d in self.own_dirs) and not under(path, self.build_dir)

    def show(self, path: str) -> str:
        return os.path.relpath(path, self.root) if under(path, self.root) else path

    def own_units(self) -> list[Unit]:
        return [u for u in self.units if self.is_own(u.path) and u.path.endswith(SOURCE_EXTENSIONS)]


def load_project(root_arg: str, source_dirs: Sequence[str], build_arg: str) -> Project:
    root = real(root_arg)
    if not os.path.isdir(root):
        raise NotChecked(f"the project root {root_arg} is not a directory")
    own_dirs = []
    for given in source_dirs:
        path = real(os.path.join(root, given))
        if not os.path.isdir(path):
            raise NotChecked(f"the own source directory {given} does not exist under {root_arg}")
        own_dirs.append(path)
    database = build_arg if build_arg.endswith(".json") else os.path.join(build_arg, "compile_commands.json")
    if not os.path.isfile(database):
        raise NotChecked(
            f"no compile database at {database}: generate it (CMake: -DCMAKE_EXPORT_COMPILE_COMMANDS=ON; "
            "meson writes it into its build directory) and pass that directory with -p"
        )
    try:
        with open(database, encoding="utf-8") as stream:
            entries = json.load(stream)
    except (OSError, ValueError) as exc:
        raise NotChecked(f"cannot read {database}: {exc}") from exc
    if not isinstance(entries, list):
        raise NotChecked(f"{database} is not a JSON array of compile commands")
    if not entries:
        raise NotChecked(f"{database} holds no compile command")
    build_dir = real(os.path.dirname(os.path.abspath(database)))
    commands: dict[str, list[Command]] = {}
    problems = []
    for index, entry in enumerate(entries):
        try:
            path, command = read_entry(entry, build_dir)
        except NotChecked as exc:
            problems.append(f"entry {index}: {exc}")
            continue
        listed = commands.setdefault(path, [])
        if command not in listed:
            listed.append(command)
    if problems:
        shown = problems[:10] + ([f"... and {len(problems) - 10} more"] if len(problems) > 10 else [])
        raise NotChecked(
            "\n  ".join([f"{database} has entries clang-tidy cannot use. One bad entry makes clang-tidy 18 drop "
                         "the whole database and run every file without the build's flags:"] + shown)
        )
    units = [Unit(path, listed[0].directory, tuple(listed)) for path, listed in commands.items()]
    return Project(root, own_dirs, build_dir, units)


def split_windows(text: str) -> list[str]:
    """Split a command line by the rules of the Microsoft C runtime, which clang follows on Windows.

    Whitespace separates arguments outside double quotes; 2n backslashes before a quote give n and the
    quote opens or closes; 2n+1 give n and a literal quote; "" inside quotes is a literal quote.
    """
    args: list[str] = []
    current: list[str] = []
    started = quoted = False
    i = 0
    while i < len(text):
        char = text[i]
        if char == "\\":
            end = i
            while end < len(text) and text[end] == "\\":
                end += 1
            count = end - i
            if end < len(text) and text[end] == '"':
                current.append("\\" * (count // 2))
                if count % 2:
                    current.append('"')
                    end += 1
            else:
                current.append("\\" * count)
            started, i = True, end
        elif char == '"':
            if quoted and text[i + 1:i + 2] == '"':
                current.append('"')
                i += 2
            else:
                quoted, i = not quoted, i + 1
            started = True
        elif char in " \t" and not quoted:
            if started:
                args.append("".join(current))
                current, started = [], False
            i += 1
        else:
            current.append(char)
            started, i = True, i + 1
    if quoted:
        raise ValueError("no closing quotation")
    if started:
        args.append("".join(current))
    return args


def split_command(text: str) -> list[str]:
    """Split a database 'command' as clang does on this platform, only to read it; nothing is run."""
    return split_windows(text) if os.name == "nt" else shlex.split(text)


def read_entry(entry: object, build_dir: str) -> tuple[str, Command]:
    """Check one compile_commands.json entry the way clang-tidy 18 reads it; return its file and command."""
    if not isinstance(entry, dict):
        raise NotChecked("not a JSON object")
    unknown = [key for key in entry if key not in ENTRY_KEYS]
    if unknown:
        raise NotChecked(f"unknown key {unknown[0]!r} (clang-tidy accepts only {', '.join(ENTRY_KEYS)})")
    for key in ("directory", "file"):
        if not isinstance(entry.get(key), str) or not entry[key]:
            raise NotChecked(f"'{key}' must be a non-empty string")
    if "output" in entry and not isinstance(entry["output"], str):
        raise NotChecked("'output' must be a string")
    if "arguments" in entry:  # clang-tidy prefers 'arguments' when both are present
        argv = entry["arguments"]
        if not isinstance(argv, list) or not all(isinstance(arg, str) for arg in argv):
            raise NotChecked("'arguments' must be a list of strings")
    elif "command" in entry:
        if not isinstance(entry["command"], str):
            raise NotChecked("'command' must be a string")
        try:
            argv = split_command(entry["command"])
        except ValueError as exc:
            raise NotChecked(f"'command' cannot be split into arguments: {exc}") from exc
    else:
        raise NotChecked("neither 'arguments' nor 'command'")
    if not argv:
        raise NotChecked("an empty compile command")
    if not argv[0] or argv[0].startswith(("-", "@")):
        raise NotChecked(f"the command does not start with the compiler but with {argv[0]!r}, which clang would "
                         "take for the compiler and drop")
    directory = real(os.path.join(build_dir, entry["directory"]))
    return real(os.path.join(directory, entry["file"])), Command(directory, tuple(argv))


def missing_response_files(unit: Unit) -> list[str]:
    """The @file arguments of the unit's compile commands that do not exist, relative to each command's directory."""
    missing = []
    for command in unit.commands:
        for arg in command.argv[1:]:
            if arg.startswith("@") and len(arg) > 1:
                path = real(os.path.join(command.directory, arg[1:]))
                if not os.path.isfile(path) and path not in missing:
                    missing.append(path)
    return missing


def including_units(units: Sequence[Unit], header: str) -> list[Unit]:
    """Translation units with an #include line naming the header's file name: candidates only."""
    name = os.path.normcase(os.path.basename(header))
    found = []
    for unit in units:
        try:
            with open(unit.path, encoding="utf-8", errors="replace") as stream:
                text = stream.read()
        except OSError:
            continue
        for line in text.splitlines():
            match = INCLUDE_LINE.match(line)
            if match and os.path.normcase(os.path.basename(match.group(1))) == name:
                found.append(unit)
                break
    return found


def select_units(project: Project, requested: Sequence[str]) -> list[Unit]:
    own = project.own_units()
    if not requested:
        if not own:
            raise NotChecked(
                "compile_commands.json has no C++ translation unit in the own source directories "
                f"({', '.join(project.show(d) for d in project.own_dirs)})"
            )
        return own
    by_path: dict[str, Unit] = {u.path: u for u in project.units}
    problems, chosen = [], []
    for given in requested:
        path = real(given)
        if not os.path.isfile(path):
            problems.append(f"{given}: no such file")
        elif path.endswith(HEADER_EXTENSIONS):
            candidates = including_units(own, path)
            hint = (
                "; translation units whose #include names it: " + ", ".join(project.show(u.path) for u in candidates)
                if candidates
                else "; no own translation unit names it in an #include line"
            )
            problems.append(
                f"{given}: a header is not a translation unit. clang-tidy analyses it through a source file that "
                f"includes it and reports it when it lies in an own source directory: pass that file{hint}"
            )
        elif not project.is_own(path):
            problems.append(f"{given}: outside the project's own source directories")
        elif not path.endswith(SOURCE_EXTENSIONS):
            problems.append(f"{given}: not a C++ source file")
        elif path not in by_path:
            problems.append(
                f"{given}: not in compile_commands.json, so its compiler flags are unknown "
                "(clang-tidy would guess them and could pass a file it never compiled as the build does)"
            )
        elif by_path[path] not in chosen:
            chosen.append(by_path[path])
    if problems:
        raise NotChecked("\n  ".join(["requested files:"] + problems))
    return chosen


# --- clang-tidy -----------------------------------------------------------------------------------

def find_tool(name: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    raise NotChecked(
        f"clang-tidy not found as '{name}'. Install it (the reference version is LLVM {REFERENCE_LLVM}) "
        "or name it with --clang-tidy; this script installs nothing"
    )


def find_config(directory: str) -> str | None:
    """The .clang-tidy (or _clang-tidy) clang-tidy finds for a file in this directory, walking up."""
    while True:
        for name in (".clang-tidy", "_clang-tidy"):
            candidate = os.path.join(directory, name)
            if os.path.isfile(candidate):
                return candidate
        parent = os.path.dirname(directory)
        if parent == directory:
            return None
        directory = parent


def config_args(config_file: str | None) -> list[str]:
    return [f"--config-file={config_file}"] if config_file else []


def tool_version(tool: str, runner: Runner) -> tuple[int, str]:
    result = runner([tool, "--version"], os.getcwd(), 60)
    match = LLVM_VERSION.search(result.output)
    if result.returncode != 0 or not match:
        raise NotChecked(f"{tool} --version failed: {result.output.strip()[:300]}")
    return int(match.group(1)), f"LLVM {match.group(1)}.{match.group(2)}.{match.group(3)}"


def config_problems(output: str) -> list[str]:
    return [line.strip() for line in output.splitlines() if CONFIG_PROBLEM.match(line.rstrip())]


def verify_configuration(tool: str, runner: Runner, directories: Sequence[str], config_file: str | None) -> None:
    for directory in directories:
        result = runner([tool, "--verify-config"] + config_args(config_file), directory, 120)
        problems = config_problems(result.output)
        if result.timed_out or result.returncode != 0 or problems:
            detail = "\n  ".join(problems or result.output.strip().splitlines()[:10])
            raise NotChecked(f"the clang-tidy configuration that applies in {directory} is not valid:\n  {detail}")


def enabled_checks(tool: str, runner: Runner, db_dir: str, unit: Unit, config_file: str | None) -> list[str]:
    argv = [tool, "-p", db_dir, "--list-checks"] + config_args(config_file) + [unit.path]
    result = runner(argv, unit.directory, 120)
    lines = result.output.splitlines()
    not_loaded = [line.strip() for line in lines if DATABASE_NOT_LOADED.match(line)]
    if not_loaded:
        raise NotChecked(f"clang-tidy could not load the compile database in {db_dir}: " + " ".join(lines[:6]).strip())
    problems = config_problems(result.output)
    if problems:
        raise NotChecked("the clang-tidy configuration is not valid:\n  " + "\n  ".join(problems))
    checks, listing = [], False
    for line in lines:
        if line.strip() == "Enabled checks:":
            listing = True
        elif listing and line[:1] in (" ", "\t") and line.strip():
            checks.append(line.strip())
    if result.timed_out or result.returncode != 0 or not checks:
        raise NotChecked(f"no clang-tidy check is enabled for {unit.path}: {result.output.strip()[:300]}")
    return checks


@dataclass(frozen=True)
class Diagnostic:
    # Where the reported name can point: relative names are resolved against the directory of each of
    # the unit's compile commands, the existing files first.
    paths: tuple[str, ...]
    line: int
    column: int
    level: str
    message: str
    check: str


@dataclass
class UnitReport:
    unit: Unit
    diagnostics: list[Diagnostic]
    failure: str | None


def candidate_paths(unit: Unit, name: str) -> tuple[str, ...]:
    directories = [c.directory for c in unit.commands] or [unit.directory]
    candidates = list(dict.fromkeys(real(os.path.join(d, name)) for d in directories))
    existing = [c for c in candidates if os.path.exists(c)]
    return tuple(existing or candidates)


def parse_run(result: RunResult, unit: Unit) -> UnitReport:
    diagnostics: list[Diagnostic] = []
    failures: list[str] = []
    for raw in result.output.splitlines():
        line = raw.rstrip()
        if not line or QUOTED_SOURCE.match(line):
            continue
        match = DIAGNOSTIC.match(line)
        if match:
            level, tag, path = match.group("level"), match.group("check"), match.group("path")
            where = f"{path}:{match.group('line')}: " if path else ""
            if level == "note":
                continue
            if not tag:
                failures.append(f"a diagnostic without a check name, so not a finding of the configured checks: {line}")
                continue
            check, *flags = tag.split(",")
            promoted = "-warnings-as-errors" in flags
            if check == "clang-diagnostic-error" or level == "fatal error" or (
                    check.startswith("clang-diagnostic-") and level == "error" and not promoted):
                failures.append(f"compiler error: {where}{match.group('message')} [{check}]")
            elif not path:
                if level == "error":
                    failures.append(f"an error outside any file: {match.group('message')} [{tag}]")
            else:
                diagnostics.append(
                    Diagnostic(candidate_paths(unit, path), int(match.group("line")), int(match.group("col")),
                               level, match.group("message"), check)
                )
            continue
        if DATABASE_NOT_LOADED.match(line):
            failures.append(f"clang-tidy could not load the compile database and ran without the build's flags: "
                            f"{line.strip()}")
        elif TOOL_FAILURE.match(line):
            failures.append(line.strip())
    if result.timed_out:
        failures.append("clang-tidy did not finish within the timeout")
    elif result.returncode not in (0, 1):
        failures.append(f"clang-tidy ended with exit code {result.returncode}: {result.output.strip()[-300:]}")
    elif result.returncode == 1 and not failures and not any(d.level == "error" for d in diagnostics):
        failures.append(f"clang-tidy exited 1 without a diagnostic that explains it: {result.output.strip()[-300:]}")
    return UnitReport(unit, diagnostics, "; ".join(dict.fromkeys(failures)) or None)


def analyse(tool: str, runner: Runner, db_dir: str, unit: Unit, config_file: str | None,
            timeout: float | None) -> UnitReport:
    argv = [tool, "-p", db_dir, "--quiet", "--header-filter=.*"] + config_args(config_file) + [unit.path]
    return parse_run(runner(argv, unit.directory, timeout), unit)


def analyse_all(tool: str, runner: Runner, project: Project, units: Sequence[Unit],
                args: argparse.Namespace) -> list[UnitReport]:
    """One report per unit, in the order of the units, however the runs end and in whatever order."""
    reports: dict[str, UnitReport] = {}
    runnable = []
    for unit in units:
        missing = missing_response_files(unit)
        if missing:
            reports[unit.path] = UnitReport(unit, [], (
                f"its compile command reads the response file(s) {', '.join(project.show(p) for p in missing)}, which "
                "do not exist. Build "
                "the project first (cmake --build <build-dir>, or the build profile the database comes from), then "
                "run the check again. CMake 3.28 and newer write <object>.modmap only during the build when they "
                "scan C++20 sources for modules (policy CMP0155)"))
        else:
            runnable.append(unit)
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.jobs)) as pool:
        futures = [(unit, pool.submit(analyse, tool, runner, project.build_dir, unit, args.config_file, args.timeout))
                   for unit in runnable]
        for unit, future in futures:
            try:
                reports[unit.path] = future.result()
            except Exception as exc:  # noqa: BLE001 - one run's internal error must not hide the other results
                reports[unit.path] = UnitReport(unit, [], f"internal error while analysing it: {exc!r}\n"
                                                          + traceback.format_exc().rstrip())
    return [reports.get(u.path) or UnitReport(u, [], "no result was produced for it") for u in units]


# --- the check ------------------------------------------------------------------------------------

def run_check(args: argparse.Namespace, runner: Runner, out: TextIO) -> int:
    def say(text: str = "") -> None:
        print(text, file=out)

    globs = parse_globs(args.errors)
    try:
        if not any(positive for positive, _ in globs):
            raise NotChecked(f"--errors '{args.errors}' makes no check mandatory")
        project = load_project(args.root, args.source_dir, args.build_dir)
        units = select_units(project, args.file)
        tool = find_tool(args.clang_tidy)
        major, version = tool_version(tool, runner)
        say(f"tidy_check: clang-tidy {version} ({tool})")
        if major != REFERENCE_LLVM:
            say(f"note: the reference version is LLVM {REFERENCE_LLVM}; check option names on this one "
                "with --dump-config and --verify-config")
        say(f"own source directories: {', '.join(project.show(d) for d in project.own_dirs)}")
        if project.root in project.own_dirs:
            say("note: the project root is an own directory, so vendored code under it counts as the project's")
        say(f"policy: a diagnostic of a check matching '{args.errors}' in an own file is a violation; "
            "other diagnostics in own files are warnings")
        first_per_dir: dict[str, Unit] = {}
        for unit in units:
            first_per_dir.setdefault(os.path.dirname(unit.path), unit)
        if not args.config_file:
            unconfigured = [d for d in sorted(first_per_dir) if find_config(d) is None]
            if unconfigured:
                raise NotChecked(
                    f"no .clang-tidy applies to {', '.join(project.show(d) for d in unconfigured)} and no "
                    "--config-file was given: clang-tidy would run its default checks, which nobody chose"
                )
        verify_configuration(tool, runner, sorted(first_per_dir), args.config_file)
        checks: list[str] = []
        for unit in first_per_dir.values():
            for name in enabled_checks(tool, runner, project.build_dir, unit, args.config_file):
                if name not in checks:
                    checks.append(name)
        mandatory = [name for name in checks if glob_matches(globs, name)]
        if not mandatory:
            raise NotChecked(f"no enabled check matches --errors '{args.errors}'; enabled: {', '.join(checks)}")
    except NotChecked as exc:
        say(f"RESULT: NOT CHECKED - {exc}")
        say("exit 2: the check could not be run correctly; this is not a pass")
        return EXIT_NOT_CHECKED

    say(f"enabled checks ({len(checks)}), mandatory {len(mandatory)}: {', '.join(checks)}")
    say(f"translation units ({len(units)}): {', '.join(project.show(u.path) for u in units)}")
    for unit in units:
        if len(unit.commands) > 1:
            say(f"note: {project.show(unit.path)} has {len(unit.commands)} compile commands; clang-tidy analyses it "
                "once for each")
    reports = analyse_all(tool, runner, project, units, args)

    own: dict[tuple[str, int, int, str, str], Diagnostic] = {}
    ignored = 0
    for report in reports:
        for diag in report.diagnostics:
            own_paths = [p for p in diag.paths if project.is_own(p)]
            if own_paths:
                own.setdefault((own_paths[0], diag.line, diag.column, diag.check, diag.message), diag)
            else:
                ignored += 1
    violations = 0
    for (path, line, column, check, message) in sorted(own, key=lambda k: (k[0], k[1], k[2], k[3])):
        mandatory_diag = glob_matches(globs, check)
        violations += mandatory_diag
        say(f"{'VIOLATION' if mandatory_diag else 'WARNING'} {project.show(path)}:{line}:{column}: "
            f"{message} [{check}]")
    if ignored:
        say(f"ignored: {ignored} diagnostic(s) outside the own source directories (third-party or build files)")
    failed = [r for r in reports if r.failure]
    for report in failed:
        say(f"NOT CHECKED {project.show(report.unit.path)}: {report.failure}")
    if failed:
        say(f"RESULT: NOT CHECKED - {len(failed)} of {len(units)} translation units could not be analysed"
            + (f"; violations in the rest: {violations}" if violations else ""))
        say("exit 2: the check did not run completely; this is not a pass")
        return EXIT_NOT_CHECKED
    if violations:
        say(f"RESULT: FAIL - violations: {violations}, translation units: {len(units)}")
        return EXIT_VIOLATIONS
    say(f"RESULT: PASS - translation units: {len(units)}, violations: 0")
    return EXIT_PASS


def run_guarded(args: argparse.Namespace, runner: Runner, out: TextIO) -> int:
    """run_check, with an internal error or an interruption reported as NOT CHECKED (2), never as 1."""
    try:
        return run_check(args, runner, out)
    except KeyboardInterrupt:
        print("RESULT: NOT CHECKED - interrupted", file=out)
    except Exception:  # noqa: BLE001 - Python would exit 1, which here means violations
        print(traceback.format_exc().rstrip(), file=out)
        print("RESULT: NOT CHECKED - internal error of tidy_check.py (traceback above)", file=out)
    print("exit 2: the check could not be run correctly; this is not a pass", file=out)
    return EXIT_NOT_CHECKED


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Read-only clang-tidy check of a C++ project's own sources. "
                    "Exit 0 passed, 1 violations, 2 not checked (never a pass)."
    )
    parser.add_argument("-p", "--build-dir", help="directory holding compile_commands.json, or the file itself")
    parser.add_argument("--root", default=".", help="project root (default: the current directory)")
    parser.add_argument("--source-dir", action="append", default=[],
                        help="an own source directory, relative to --root; repeat for each")
    parser.add_argument("--file", action="append", default=[],
                        help="check only this own source file (repeatable); default: every own translation unit")
    parser.add_argument("--clang-tidy", default="clang-tidy", help="clang-tidy executable (default: clang-tidy)")
    parser.add_argument("--config-file", help="a clang-tidy configuration file instead of the .clang-tidy lookup")
    parser.add_argument("--errors", default=DEFAULT_ERRORS,
                        help=f"checks whose diagnostics are violations, as clang-tidy globs "
                             f"(default: '{DEFAULT_ERRORS}')")
    parser.add_argument("--jobs", type=int, default=min(8, os.cpu_count() or 1), help="parallel clang-tidy runs")
    parser.add_argument("--timeout", type=float, default=900.0, help="seconds per translation unit (default 900)")
    parser.add_argument("--self-test", action="store_true", help="test this script and exit")
    parser.add_argument("--e2e", action="store_true",
                        help="with --self-test: also run the real clang-tidy on a fixture (exit 2 if it is missing)")
    return parser


# --- self-test ------------------------------------------------------------------------------------

class FakeTidy:
    """Stands in for clang-tidy in the self-test: answers by the kind of call and the file name."""

    def __init__(self, units: dict[str, RunResult] | None = None, verify: RunResult | None = None,
                 checks: RunResult | None = None, delays: dict[str, float] | None = None,
                 raise_for: str | None = None) -> None:
        self.units = units or {}
        self.verify = verify or RunResult(0, "No config errors detected.\n")
        self.checks = checks or RunResult(0, "Enabled checks:\n    readability-identifier-naming\n\n")
        self.delays = delays or {}  # seconds before answering for a file: changes the order runs finish in
        self.raise_for = raise_for  # "--version" or a file name: raise instead of answering
        self.calls: list[list[str]] = []

    def __call__(self, argv: Sequence[str], cwd: str, timeout: float | None) -> RunResult:
        self.calls.append(list(argv))
        name = os.path.basename(argv[-1])
        if self.raise_for in (name, argv[-1]) and "--list-checks" not in argv:
            raise RuntimeError(f"planted failure for {self.raise_for}")
        if "--version" in argv:
            return RunResult(0, "Ubuntu LLVM version 18.1.3\n  Optimized build.\n")
        if "--verify-config" in argv:
            return self.verify
        if "--list-checks" in argv:
            return self.checks
        time.sleep(self.delays.get(name, 0.0))
        return self.units.get(name, RunResult(0, ""))


def analysis_calls(runner: FakeTidy, name: str) -> int:
    return sum(1 for call in runner.calls if "--quiet" in call and os.path.basename(call[-1]) == name)


def database_cases(base: str, expect: Callable[..., None], check: Callable[..., tuple[int, str]],
                   me: list[str]) -> None:
    """Entries clang-tidy 18 cannot use: measured, each makes it drop the database and run without flags,
    crash, or lose a flag. Each is reported before clang-tidy analyses anything."""
    root = make_fixture(os.path.join(base, "db"), with_config=True)
    build = os.path.join(root, "build")
    database = os.path.join(build, "compile_commands.json")
    main = "../src/main.cpp"
    good = {"directory": build, "file": main, "arguments": ["clang++", "-std=c++20", "-I../include", "-c", main]}
    no_directory = {key: value for key, value in good.items() if key != "directory"}
    bad: list[tuple[str, object, str]] = [
        ("an entry without 'arguments' and 'command'", [{"directory": build, "file": main}],
         "neither 'arguments' nor 'command'"),
        ("empty 'arguments'", [dict(good, arguments=[])], "an empty compile command"),
        ("an empty 'command'", [{"directory": build, "file": main, "command": ""}], "an empty compile command"),
        ("'arguments' without the compiler", [dict(good, arguments=["-std=c++20", "-c", main])],
         "does not start with the compiler"),
        ("'arguments' as a string", [dict(good, arguments="clang++ -c ../src/main.cpp")], "must be a list of strings"),
        ("'arguments' with a number", [dict(good, arguments=["clang++", 1, "-c", main])], "must be a list of strings"),
        ("an unknown key", [dict(good, target="x86_64")], "unknown key 'target'"),
        ("no 'directory'", [no_directory], "'directory' must be a non-empty string"),
        ("an empty 'directory'", [dict(good, directory="")], "'directory' must be a non-empty string"),
        ("'file' that is not a string", [dict(good, file=1)], "'file' must be a non-empty string"),
        ("a database that is not an array", good, "not a JSON array"),
        ("a bad third-party entry next to a good own one",
         [good, {"directory": build, "file": "_deps/lib/src/lib.cpp"}], "entry 1:"),
        ("a 'command' with an unterminated quote", [{"directory": build, "file": main,
                                                    "command": 'clang++ "-DX=a -c ../src/main.cpp'}],
         "cannot be split"),
    ]
    for name, entries, wanted in bad:
        write(database, json.dumps(entries))
        fake = FakeTidy()
        code, text = check(root, fake, *me)
        expect(f"database: {name} is NOT CHECKED before clang-tidy runs",
               code == 2 and wanted in text and analysis_calls(fake, "main.cpp") == 0, text)
    for name, entries in (("an 'output' key", [dict(good, output="main.o")]),
                          ("a 'command' with a quoted argument holding a space",
                           [{"directory": build, "file": main,
                             "command": 'clang++ "-DGREETING=hello world" -I../include -c ../src/main.cpp'}])):
        write(database, json.dumps(entries))
        code, text = check(root, FakeTidy(), *me)
        expect(f"database: {name} is accepted", code == 0, text)


LOAD_FAILURE = (  # clang-tidy 18.1.3, an entry without "command" or "arguments"; it then exits 0
    "Error while trying to load a compilation database:\n"
    "Could not auto-detect compilation database from directory \"build\"\n"
    "No compilation database found in /p/build or any parent directory\n"
    "fixed-compilation-database: Error while opening fixed database: No such file or directory\n"
    "json-compilation-database: Missing key: \"command\" or \"arguments\".\n"
    "Running without flags.\n"
)


def output_cases(base: str, expect: Callable[..., None], check: Callable[..., tuple[int, str]],
                 me: list[str], own_warning: str) -> None:
    """How a run's output is read: by the place of a message in its line, never by a substring."""
    root = make_fixture(os.path.join(base, "output"), with_config=True)
    quoted = ("    3 | class bad_widget {}; // Error while processing x.cpp. Error parsing y. Running without flags.\n"
              "      |       ^~~~~~~~~~\n"
              "    4 | x.cpp:1:2: error: looks like a header [clang-diagnostic-error]\n")
    code, text = check(root, FakeTidy({"main.cpp": RunResult(0, own_warning + quoted)}), *me)
    expect("a quoted source line holding clang-tidy's own messages or a header is not mistaken for them (exit 1)",
           code == 1, text)
    plain = "class bad_widget {}; // see Error while processing, Error parsing and Running without flags\n      ^\n"
    code, text = check(root, FakeTidy({"main.cpp": RunResult(0, own_warning + plain)}), *me)
    expect("a source line quoted without a gutter (clang 16 and older) is not read as a message either (exit 1)",
           code == 1, text)
    code, text = check(root, FakeTidy({"main.cpp": RunResult(0, LOAD_FAILURE)}), *me)
    expect("a run that could not load the database and ran without flags is NOT CHECKED, although it exits 0",
           code == 2 and "could not load the compile database" in text, text)
    code, text = check(root, FakeTidy(checks=RunResult(
        0, LOAD_FAILURE + "Enabled checks:\n    readability-identifier-naming\n\n")), *me)
    expect("--list-checks reporting a database it could not load is NOT CHECKED",
           code == 2 and "could not load the compile database" in text, text)
    nested = (f"{root}/include/app/.clang-tidy:2:6: error: Unexpected token. Expected Key or Block End\n"
              "  bad: [\n     ^\n")
    code, text = check(root, FakeTidy({"main.cpp": RunResult(0, own_warning + nested)}), *me)
    expect("an error without a check name (a nested .clang-tidy that does not parse) is NOT CHECKED with exit 0",
           code == 2 and "without a check name" in text and "VIOLATION" in text, text)
    code, text = check(root, FakeTidy({"main.cpp": RunResult(0, "../src/main.cpp:1:1: warning: something new\n")}),
                       *me)
    expect("a warning without a check name is NOT CHECKED", code == 2, text)
    werror = "../src/main.cpp:2:18: error: unused variable 'unused' [clang-diagnostic-unused-variable]\n"
    code, text = check(root, FakeTidy({"main.cpp": RunResult(1, werror)}), *me)
    expect("a compiler warning the compile command made an error (-Werror) is a compiler error: NOT CHECKED",
           code == 2 and "compiler error" in text, text)
    promoted = ("../src/main.cpp:2:18: error: unused variable 'unused' "
                "[clang-diagnostic-unused-variable,-warnings-as-errors]\n")
    code, text = check(root, FakeTidy({"main.cpp": RunResult(1, promoted)}), *me)
    expect("a compiler warning the project's WarningsAsErrors raised is a WARNING under the default policy (exit 0)",
           code == 0 and "WARNING src" in text, text)
    code, text = check(root, FakeTidy({"main.cpp": RunResult(1, promoted)}), *me, "--errors", "*")
    expect("... and a VIOLATION when --errors makes compiler diagnostics mandatory (exit 1)", code == 1, text)
    code, text = check(root, FakeTidy({"main.cpp": RunResult(0, own_warning + "../src/main.cpp:1:1: note: x\n")}), *me)
    expect("a note is neither a finding nor a failure", code == 1, text)


def unit_cases(base: str, expect: Callable[..., None], check: Callable[..., tuple[int, str]],
               me: list[str], own_warning: str) -> None:
    """Response files, several commands for one file, mixed results and internal errors."""
    root = make_fixture(os.path.join(base, "units"), with_config=True)
    build = os.path.join(root, "build")
    database = os.path.join(build, "compile_commands.json")
    main = "../src/main.cpp"
    flags = ["clang++", "-std=c++20", "-I../include"]
    write(database, json.dumps([{"directory": build, "file": main,
                                 "arguments": flags + ["@rsp/main.rsp", "-c", main]}]))
    fake = FakeTidy({"main.cpp": RunResult(0, own_warning)})
    code, text = check(root, fake, *me)
    expect("a response file the build has not written yet is NOT CHECKED, names the file and says to build first",
           code == 2 and "main.rsp" in text and "Build the project first" in text
           and analysis_calls(fake, "main.cpp") == 0, text)
    write(os.path.join(build, "rsp", "main.rsp"), "-DFROM_RESPONSE_FILE\n")
    code, text = check(root, fake, *me)
    expect("once the response file exists, nothing is demanded and the unit is analysed", code == 1, text)
    write(database, json.dumps([{"directory": build, "file": main,
                                 "command": 'clang++ -std=c++20 -I../include "@rsp dir/main.rsp" -c ../src/main.cpp'}]))
    code, text = check(root, FakeTidy(), *me)
    expect("a quoted response file with a space is resolved against the entry's directory",
           code == 2 and os.path.join("build", "rsp dir", "main.rsp") in text, text)
    write(os.path.join(build, "rsp dir", "main.rsp"), "\n")
    code, text = check(root, FakeTidy(), *me)
    expect("... and passes once it exists", code == 0, text)

    sub = os.path.join(build, "sub")
    os.makedirs(sub)
    write(database, json.dumps([
        {"directory": build, "file": main, "arguments": flags + ["-c", main]},
        {"directory": sub, "file": "../../src/main.cpp",
         "arguments": ["clang++", "-std=c++20", "-I../../include", "-c", "../../src/main.cpp"]},
    ]))
    from_sub = "../../include/app/widget.hpp:3:7: warning: invalid case style for class 'bad_widget' " \
               "[readability-identifier-naming]\n"
    code, text = check(root, FakeTidy({"main.cpp": RunResult(0, from_sub)}), *me)
    expect("with two compile commands for one file, a header named relative to the second one's directory is "
           "still the project's (exit 1)",
           code == 1 and "2 compile commands" in text and os.path.join("include", "app", "widget.hpp") in text, text)

    extra = "../src/extra.cpp"
    crash = RunResult(-11, "Stack dump:\n")
    for order in ((main, extra), (extra, main)):
        write(database, json.dumps([{"directory": build, "file": f, "arguments": flags + ["-c", f]} for f in order]))
        for slow in ("main.cpp", "extra.cpp"):
            for results in ({"main.cpp": RunResult(0, own_warning), "extra.cpp": crash},
                            {"main.cpp": crash, "extra.cpp": RunResult(0, own_warning)}):
                code, text = check(root, FakeTidy(results, delays={slow: 0.05}), *me, "--jobs", "2")
                expect(f"a violation and a crash give 2 (database order {os.path.basename(order[0])} first, "
                       f"{slow} finishing last)", code == 2 and "violations in the rest: 1" in text, text)
        code, text = check(root, FakeTidy({"main.cpp": RunResult(0, own_warning)}, delays={"main.cpp": 0.05}),
                           *me, "--jobs", "2")
        expect(f"a violation and a clean unit give 1 (database order {os.path.basename(order[0])} first)",
               code == 1, text)
    code, text = check(root, FakeTidy({"main.cpp": RunResult(0, own_warning)}, raise_for="extra.cpp"),
                       *me, "--jobs", "2")
    expect("an internal error in one run is NOT CHECKED for that unit, keeps its traceback and the other results",
           code == 2 and "internal error while analysing" in text and "planted failure" in text
           and "Traceback" in text and "VIOLATION" in text, text)
    args = build_parser().parse_args(["-p", build, "--root", root, "--source-dir", "src", "--source-dir", "include"]
                                     + me)
    out = io.StringIO()
    code = run_guarded(args, FakeTidy(raise_for="--version"), out)
    expect("an unexpected exception anywhere is NOT CHECKED (2, not Python's 1), with the traceback",
           code == 2 and "Traceback" in out.getvalue() and "internal error of tidy_check.py" in out.getvalue(),
           out.getvalue())


def write(path: str, text: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as stream:
        stream.write(text)


def make_fixture(base: str, with_config: bool) -> str:
    """The minimal example: own .cpp and .hpp, a third-party .cpp in the database and a third-party
    header, under a developer directory whose path contains 'src' and a regex metacharacter."""
    root = os.path.join(base, "home", "dev+1", "src", "project")
    write(os.path.join(root, "src", "main.cpp"),
          '#include "app/widget.hpp"\n#include "lib/header.hpp"\nint main() { return 0; }\n')
    write(os.path.join(root, "src", "extra.cpp"), "int Extra() { return 1; }\n")
    write(os.path.join(root, "src", "tool.c"), "int tool(void) { return 0; }\n")
    write(os.path.join(root, "include", "app", "widget.hpp"),
          "#ifndef APP_WIDGET_HPP_\n#define APP_WIDGET_HPP_\nclass bad_widget {};\n#endif\n")
    deps = os.path.join(root, "build", "_deps", "lib")
    write(os.path.join(deps, "include", "lib", "header.hpp"),
          "#ifndef LIB_HEADER_HPP_\n#define LIB_HEADER_HPP_\nclass third_party_header {};\n#endif\n")
    write(os.path.join(deps, "src", "lib.cpp"), "class third_party_source {};\n")
    build = os.path.join(root, "build")
    lib_cpp = os.path.join(deps, "src", "lib.cpp")
    flags = ["clang++", "-std=c++20", "-I../include", "-I_deps/lib/include", "-c"]
    database = [
        {"directory": build, "file": "../src/main.cpp", "arguments": flags + ["../src/main.cpp"]},
        {"directory": build, "file": "../src/main.cpp", "arguments": flags + ["../src/main.cpp"]},
        {"directory": build, "file": "../src/tool.c", "arguments": ["clang", "-c", "../src/tool.c"]},
        {"directory": build, "file": lib_cpp, "arguments": ["clang++", "-std=c++20", "-c", lib_cpp]},
    ]
    write(os.path.join(build, "compile_commands.json"), json.dumps(database, indent=1))
    if with_config:
        write(os.path.join(root, ".clang-tidy"),
              "Checks: '-*,readability-identifier-naming'\nCheckOptions:\n"
              "  readability-identifier-naming.ClassCase: CamelCase\n")
    return root


def tree_digest(root: str) -> str:
    digest = hashlib.sha256()
    for directory, dirs, files in os.walk(root):
        dirs.sort()
        for name in sorted(files):
            path = os.path.join(directory, name)
            digest.update(path.encode("utf-8", "replace"))
            with open(path, "rb") as stream:
                digest.update(stream.read())
    return digest.hexdigest()


def self_test(e2e: bool, clang_tidy: str) -> int:
    passed: list[str] = []
    failed: list[str] = []

    def expect(name: str, condition: bool, detail: str = "") -> None:
        (passed if condition else failed).append(name)
        print(f"{'ok  ' if condition else 'FAIL'} {name}" + ("" if condition else f"\n     {detail}"))

    def check(root: str, runner: Runner, *extra: str) -> tuple[int, str]:
        args = build_parser().parse_args(
            ["-p", os.path.join(root, "build"), "--root", root, "--source-dir", "src", "--source-dir", "include",
             "--jobs", "1"] + list(extra))
        out = io.StringIO()
        return run_check(args, runner, out), out.getvalue()

    me = ["--clang-tidy", sys.executable]  # an executable that exists; FakeTidy answers instead of it
    with tempfile.TemporaryDirectory(prefix="tidy_check_selftest_") as base:
        root = make_fixture(base, with_config=True)
        header = os.path.join(root, "build", "_deps", "lib", "include", "lib", "header.hpp")
        expect("the filter '(include|src)/' picks the third-party header (the counterexample)",
               re.search(r"(include|src)/", header.replace(os.sep, "/")) is not None)
        project = load_project(root, ["src", "include"], os.path.join(root, "build"))
        expect("only own C++ translation units are selected (no third-party .cpp, no .c, no duplicate)",
               [project.show(u.path) for u in project.own_units()] == [os.path.join("src", "main.cpp")],
               str([project.show(u.path) for u in project.own_units()]))
        build = os.path.join(root, "build")
        expect("a header named relative to the build directory resolves into the own directory",
               project.is_own(real(os.path.join(build, "../include/app/widget.hpp"))))
        expect("the third-party header is not the project's, although its path contains 'src' and 'include'",
               not project.is_own(real(header)))
        expect("the build directory never counts as own", not project.is_own(real(os.path.join(build, "x.cpp"))))

        before = tree_digest(root)
        own_warning = "../include/app/widget.hpp:3:7: warning: invalid case style for class 'bad_widget' " \
                      "[readability-identifier-naming]\n"
        third_warning = "_deps/lib/include/lib/header.hpp:3:7: warning: invalid case style for class " \
                        "'third_party_header' [readability-identifier-naming]\n"
        code, text = check(root, FakeTidy(), *me)
        expect("a clean run passes with exit 0", code == 0 and "RESULT: PASS" in text, text)
        fake = FakeTidy({"main.cpp": RunResult(0, own_warning + third_warning)})
        code, text = check(root, fake, *me)
        expect("a violation in the own header, named relatively, gives exit 1",
               code == 1 and f"VIOLATION {os.path.join('include', 'app', 'widget.hpp')}:3:7" in text, text)
        expect("the third-party header's diagnostic is ignored, not a violation",
               "ignored: 1 " in text and "third_party_header" not in text, text)
        expect("no option that writes files is ever passed to clang-tidy",
               not any(a.split("=", 1)[0] in WRITING_OPTIONS for call in fake.calls for a in call))
        expect("clang-tidy runs with --header-filter=.* and decides nothing about ownership itself",
               any("--header-filter=.*" in call for call in fake.calls))
        code, text = check(root, fake, *me, "--errors", "bugprone-*")
        expect("a policy that makes no enabled check mandatory is NOT CHECKED",
               code == 2 and "no enabled check matches" in text, text)
        code, text = check(root, FakeTidy({"main.cpp": RunResult(0, own_warning)}, checks=RunResult(
            0, "Enabled checks:\n    bugprone-use-after-move\n    readability-identifier-naming\n\n")),
            *me, "--errors", "bugprone-*")
        expect("a diagnostic of a check outside --errors is a WARNING and the run passes",
               code == 0 and f"WARNING {os.path.join('include', 'app', 'widget.hpp')}:3:7" in text, text)
        wae = "../include/app/widget.hpp:3:7: error: invalid case style for class 'bad_widget' " \
              "[readability-identifier-naming,-warnings-as-errors]\n"
        code, text = check(root, FakeTidy({"main.cpp": RunResult(1, wae)}), *me)
        expect("a warning promoted by the project's WarningsAsErrors is a violation (exit 1), not a tool failure",
               code == 1, text)
        compile_error = "/x/src/main.cpp:1:10: error: 'nope.hpp' file not found [clang-diagnostic-error]\n" \
                        "Found compiler error(s).\n"
        code, text = check(root, FakeTidy({"main.cpp": RunResult(1, compile_error)}), *me)
        expect("a compiler error is NOT CHECKED (exit 2), not a violation", code == 2 and "NOT CHECKED" in text, text)
        parse_error = (f"{root}/.clang-tidy:2:1: error: unknown key 'BogusKey'\nError parsing {root}/.clang-tidy: "
                       "Invalid argument\nNo config errors detected.\n")
        code, text = check(root, FakeTidy(verify=RunResult(0, parse_error)), *me)
        expect("a .clang-tidy that does not parse is NOT CHECKED although --verify-config exits 0",
               code == 2 and "not valid" in text, text)
        misspelled = (f"{root}/.clang-tidy: warning: unknown check option 'readability-identifier-naming.ClasCase'; "
                      "did you mean 'readability-identifier-naming.ClassCase' [-verify-config]\n")
        code, text = check(root, FakeTidy(verify=RunResult(1, misspelled)), *me)
        expect("a misspelled option reported by --verify-config is NOT CHECKED", code == 2, text)
        code, text = check(root, FakeTidy(checks=RunResult(1, "No checks enabled.\n")), *me)
        expect("no enabled check is NOT CHECKED", code == 2 and "no clang-tidy check is enabled" in text, text)
        bare = make_fixture(os.path.join(base, "bare"), with_config=False)
        code, text = check(bare, FakeTidy(), *me)
        expect("no .clang-tidy and no --config-file is NOT CHECKED (clang-tidy's defaults were never chosen)",
               code == 2 and "no .clang-tidy applies" in text, text)
        code, text = check(bare, FakeTidy(), *me, "--config-file", os.path.join(root, ".clang-tidy"))
        expect("--config-file stands in for a missing .clang-tidy", code == 0, text)
        code, text = check(root, FakeTidy(), "--clang-tidy", "no-such-clang-tidy-for-the-self-test")
        expect("a missing clang-tidy is NOT CHECKED and nothing is installed",
               code == 2 and "installs nothing" in text, text)
        for name, result in (("a timeout", RunResult(-1, "", timed_out=True)),
                             ("a crash", RunResult(-11, "Stack dump:\n")),
                             ("exit 1 without an explaining diagnostic", RunResult(1, "something odd\n"))):
            code, text = check(root, FakeTidy({"main.cpp": result}), *me)
            expect(f"{name} is NOT CHECKED", code == 2, text)
        code, text = check(root, FakeTidy({"main.cpp": RunResult(0, own_warning)}), *me,
                           "--file", os.path.join(root, "src", "missing.cpp"))
        expect("a requested file that does not exist is NOT CHECKED", code == 2 and "no such file" in text, text)
        code, text = check(root, FakeTidy(), *me, "--file", os.path.join(root, "include", "app", "widget.hpp"))
        expect("a requested header is NOT CHECKED and names the source file that includes it",
               code == 2 and "a header is not a translation unit" in text and "main.cpp" in text, text)
        code, text = check(root, FakeTidy(), *me,
                           "--file", os.path.join(root, "build", "_deps", "lib", "src", "lib.cpp"))
        expect("a requested third-party file is NOT CHECKED", code == 2 and "outside the project's own" in text, text)
        code, text = check(root, FakeTidy(), *me, "--file", os.path.join(root, "src", "extra.cpp"))
        expect("a requested file missing from compile_commands.json is NOT CHECKED (no guessed flags)",
               code == 2 and "not in compile_commands.json" in text, text)
        code, text = check(root, FakeTidy({"main.cpp": RunResult(0, own_warning)}), *me,
                           "--file", os.path.join(root, "src", "main.cpp"))
        expect("a requested own file is checked", code == 1, text)
        expect("the check wrote nothing into the project", tree_digest(root) == before)

        empty = os.path.join(base, "empty")
        os.makedirs(os.path.join(empty, "src"))
        args = build_parser().parse_args(["-p", os.path.join(empty, "build"), "--root", empty, "--source-dir", "src"]
                                         + me)
        out = io.StringIO()
        expect("a missing compile database is NOT CHECKED",
               run_check(args, FakeTidy(), out) == 2 and "no compile database" in out.getvalue(), out.getvalue())
        write(os.path.join(empty, "build", "compile_commands.json"), "[")
        out = io.StringIO()
        expect("an unreadable compile database is NOT CHECKED", run_check(args, FakeTidy(), out) == 2, out.getvalue())
        write(os.path.join(empty, "build", "compile_commands.json"), "[]")
        out = io.StringIO()
        expect("an empty compile database is NOT CHECKED", run_check(args, FakeTidy(), out) == 2, out.getvalue())
        write(os.path.join(empty, "build", "compile_commands.json"),
              json.dumps([{"directory": os.path.join(empty, "build"), "file": "elsewhere.cpp",
                           "arguments": ["clang++", "-c", "elsewhere.cpp"]}]))
        out = io.StringIO()
        expect("a database with no own translation unit is NOT CHECKED (empty selection)",
               run_check(args, FakeTidy(), out) == 2 and "no C++ translation unit" in out.getvalue(), out.getvalue())

        database_cases(base, expect, check, me)
        output_cases(base, expect, check, me, own_warning)
        unit_cases(base, expect, check, me, own_warning)

    globs = parse_globs("*,-clang-diagnostic-*,clang-diagnostic-unused-variable")
    expect("the last matching glob decides", glob_matches(globs, "clang-diagnostic-unused-variable")
           and not glob_matches(globs, "clang-diagnostic-error") and glob_matches(globs, "bugprone-x"))
    match = DIAGNOSTIC.match(r"C:\proj\src\a.cpp:3:7: warning: use [[nodiscard]] here [modernize-use-nodiscard]")
    expect("a diagnostic with a drive letter and brackets in its message parses",
           match is not None and match.group("path") == r"C:\proj\src\a.cpp"
           and match.group("check") == "modernize-use-nodiscard")
    try:
        run_process([sys.executable, "--fix"], os.getcwd(), 10)
        refused = False
    except ValueError:
        refused = True
    expect("run_process refuses an option that writes files", refused)
    for text, wanted in ((r'clang++ "-DX=a b" -c "C:\dir with space\a.cpp"',
                          ["clang++", "-DX=a b", "-c", "C:\\dir with space\\a.cpp"]),
                         (r'cl "@CMakeFiles\app dir\a.cpp.obj.modmap" /c',
                          ["cl", "@CMakeFiles\\app dir\\a.cpp.obj.modmap", "/c"]),
                         (r'a\\"b c" d', ["a\\b c", "d"]), (r'a\"b', ['a"b']), ('"a""b"', ['a"b']),
                         ('x ""', ["x", ""])):
        expect(f"Windows rules split {text!r}", split_windows(text) == wanted, str(split_windows(text)))
    try:
        split_windows('clang++ "-DX=a')
        unterminated = False
    except ValueError:
        unterminated = True
    expect("an unterminated quote in a Windows command is an error, not a guess", unterminated)
    expect("POSIX rules keep a quoted response file with a space as one argument",
           shlex.split("clang++ '-DX=a b' \"@rsp dir/x.rsp\" -c a.cpp")
           == ["clang++", "-DX=a b", "@rsp dir/x.rsp", "-c", "a.cpp"])

    status = EXIT_PASS
    if e2e:
        status = end_to_end(clang_tidy, expect)
    print(f"self-test: {len(passed)} passed, {len(failed)} failed"
          + ("" if e2e else "; end-to-end not run (add --e2e to run it with a real clang-tidy)"))
    if failed:
        return 1
    return status


def end_to_end(clang_tidy: str, expect: Callable[..., None]) -> int:
    tool = shutil.which(clang_tidy)
    if not tool:
        print(f"end-to-end: NOT RUN - clang-tidy not found as '{clang_tidy}' (nothing is installed)")
        return EXIT_NOT_CHECKED
    with tempfile.TemporaryDirectory(prefix="tidy_check_e2e_") as base:
        root = make_fixture(base, with_config=True)
        build = os.path.join(root, "build")

        def check(*extra: str) -> tuple[int, str]:
            args = build_parser().parse_args(
                ["-p", build, "--root", root, "--source-dir", "src", "--source-dir", "include",
                 "--clang-tidy", tool, "--jobs", "1"] + list(extra))
            out = io.StringIO()
            return run_check(args, run_process, out), out.getvalue()

        def direct(header_filter: str) -> str:
            return run_process([tool, "-p", build, "--quiet", f"--header-filter={header_filter}",
                                os.path.join(root, "src", "main.cpp")], build, 300).output

        before = tree_digest(root)
        code, text = check()
        print(f"     clang-tidy {tool}: exit {code}")
        expect("e2e: the planted violation in the own header is found, exit 1",
               code == 1 and f"VIOLATION {os.path.join('include', 'app', 'widget.hpp')}:3:7" in text, text)
        expect("e2e: only the own .cpp was analysed; the third-party .cpp and header produced no violation",
               f"translation units (1): {os.path.join('src', 'main.cpp')}" in text
               and "third_party" not in text, text)
        expect("e2e: no file changed", tree_digest(root) == before)
        expect("e2e: the real tool with '(include|src)/' reports the third-party header (the counterexample)",
               "third_party_header" in direct("(include|src)/"))
        anchored = "^" + re.escape(root) + "/(src|include)/"
        expect("e2e: the real tool with a filter anchored to the absolute root hides the own header named relatively",
               "bad_widget" not in direct(anchored))
        widget = os.path.join(root, "include", "app", "widget.hpp")
        write(widget, "#ifndef APP_WIDGET_HPP_\n#define APP_WIDGET_HPP_\nclass Widget {};\n#endif\n")
        code, text = check()
        expect("e2e: after the fix the check passes, exit 0", code == 0 and "RESULT: PASS" in text, text)
        code, text = check("--file", os.path.join(root, "src", "missing.cpp"))
        expect("e2e: a requested missing .cpp is NOT CHECKED (exit 2), never a pass", code == 2, text)
        code, text = check("--file", widget)
        expect("e2e: a requested header is NOT CHECKED and points to main.cpp", code == 2 and "main.cpp" in text, text)
        config = os.path.join(root, ".clang-tidy")
        with open(config, encoding="utf-8") as stream:
            good = stream.read()
        write(widget, "#ifndef APP_WIDGET_HPP_\n#define APP_WIDGET_HPP_\nclass bad_widget {};\n#endif\n")
        write(config, good.replace("CheckOptions:", "BogusKey: 1\nCheckOptions:"))
        alone = run_process([tool, "-p", build, "--quiet", "--header-filter=.*",
                             os.path.join(root, "src", "main.cpp")], build, 300)
        code, text = check()
        expect("e2e: an unparsable .clang-tidy is NOT CHECKED, while clang-tidy alone exits 0 without the violation",
               code == 2 and alone.returncode == 0 and "bad_widget" not in alone.output, text + alone.output)
        write(config, good)
        write(os.path.join(root, "src", "main.cpp"), '#include "app/nope.hpp"\nint main() { return 0; }\n')
        code, text = check()
        expect("e2e: a compiler error is NOT CHECKED (exit 2)", code == 2 and "compiler error" in text, text)
        end_to_end_more(tool, root, check, expect)
    return EXIT_PASS


def end_to_end_more(tool: str, root: str, check: Callable[..., tuple[int, str]], expect: Callable[..., None]) -> None:
    """The defects of 1.1.0 and the measured traps, against the real clang-tidy."""
    build = os.path.join(root, "build")
    database = os.path.join(build, "compile_commands.json")
    main_cpp, extra_cpp = os.path.join(root, "src", "main.cpp"), os.path.join(root, "src", "extra.cpp")
    widget = os.path.join(root, "include", "app", "widget.hpp")
    main = "../src/main.cpp"
    flags = ["clang++", "-std=c++20", "-I../include"]

    def alone(path: str) -> RunResult:
        return run_process([tool, "-p", build, "--quiet", "--header-filter=.*", path], build, 300)

    for name, entry in (("an entry without 'arguments' and 'command'",
                         {"directory": build, "file": "../src/extra.cpp"}),
                        ("an entry with an unknown key", {"directory": build, "file": "../src/extra.cpp",
                                                          "arguments": ["clang++", "-c", "../src/extra.cpp"],
                                                          "target": "x86_64"})):
        write(database, json.dumps([entry]))
        raw = alone(extra_cpp)
        code, text = check()
        expect(f"e2e: {name}: clang-tidy alone runs without flags and exits 0, the check is NOT CHECKED",
               raw.returncode == 0 and "Running without flags" in raw.output and code == 2, text + raw.output)

    write(database, json.dumps([{"directory": build, "file": main, "arguments": flags + ["-c", main]}]))
    write(widget, "#ifndef APP_WIDGET_HPP_\n#define APP_WIDGET_HPP_\nclass Widget {};\n#endif\n")
    write(main_cpp, '#include "app/widget.hpp"\n'
                    'const char* const kNote = "Error while processing x. Running without flags."; class bad_main {};\n'
                    "int main() { return 0; }\n")
    code, text = check()
    expect("e2e: a violation on a line quoting clang-tidy's own messages is a violation (exit 1), not NOT CHECKED",
           code == 1 and f"VIOLATION {os.path.join('src', 'main.cpp')}:2" in text and "NOT CHECKED" not in text, text)

    nested = os.path.join(root, "include", "app", ".clang-tidy")
    write(nested, 'Checks: "-*,readability-identifier-naming"\n  bad: [\n')
    raw = alone(main_cpp)
    code, text = check()
    expect("e2e: an unparsable .clang-tidy next to an own header: clang-tidy alone exits 0, the check is NOT CHECKED",
           raw.returncode == 0 and code == 2, text + raw.output)
    os.remove(nested)

    write(database, json.dumps([{"directory": build, "file": main,
                                 "arguments": flags + ["@rsp/main.rsp", "-c", main]}]))
    raw = alone(main_cpp)
    code, text = check()
    expect("e2e: a response file not built yet: clang-tidy reports a missing input, the check says to build first",
           "no such file or directory: '@rsp/main.rsp'" in raw.output and code == 2
           and "Build the project first" in text, text + raw.output)
    write(os.path.join(build, "rsp", "main.rsp"), "-DFROM_RESPONSE_FILE\n")
    code, text = check()
    expect("e2e: with the response file in place the unit is analysed (exit 1 for the planted violation)",
           code == 1 and "bad_main" in text, text)

    write(main_cpp, '#include "app/widget.hpp"\nint main() { int unused = 0; return 0; }\n')
    write(database, json.dumps([{"directory": build, "file": main,
                                 "arguments": flags + ["-Wall", "-Werror", "-c", main]}]))
    code, text = check()
    expect("e2e: -Werror in the compile command turns a compiler warning into a compiler error: NOT CHECKED",
           code == 2 and "compiler error" in text and "clang-diagnostic-unused-variable" in text, text)
    config = os.path.join(root, ".clang-tidy")
    with open(config, encoding="utf-8") as stream:
        good = stream.read()
    write(config, good.replace("'-*,readability-identifier-naming'",
                               "'-*,clang-diagnostic-*,readability-identifier-naming'\n"
                               "WarningsAsErrors: 'clang-diagnostic-*'"))
    write(database, json.dumps([{"directory": build, "file": main, "arguments": flags + ["-Wall", "-c", main]}]))
    raw = alone(main_cpp)
    code, text = check()
    expect("e2e: a compiler warning raised by WarningsAsErrors keeps its name: a WARNING under the default policy",
           raw.returncode == 1 and "-warnings-as-errors]" in raw.output and code == 0 and "WARNING" in text,
           text + raw.output)
    code, text = check("--errors", "*")
    expect("e2e: ... and a VIOLATION with --errors '*'", code == 1, text)
    write(config, good)

    write(widget, "#ifndef APP_WIDGET_HPP_\n#define APP_WIDGET_HPP_\nclass bad_widget {};\n#endif\n")
    write(main_cpp, '#include "app/widget.hpp"\nint main() { return 0; }\n')
    sub = os.path.join(build, "sub")
    os.makedirs(sub, exist_ok=True)
    write(database, json.dumps([
        {"directory": build, "file": main, "arguments": flags + ["-c", main]},
        {"directory": sub, "file": "../../src/main.cpp",
         "arguments": ["clang++", "-std=c++20", "-I../../include", "-c", "../../src/main.cpp"]},
    ]))
    code, text = check()
    expect("e2e: two compile commands for one file: both run, the own header's violation is found once",
           code == 1 and "2 compile commands" in text and text.count("VIOLATION") == 1, text)


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.self_test:
        return self_test(args.e2e, args.clang_tidy)
    if not args.build_dir or not args.source_dir:
        parser.error("-p and at least one --source-dir are required")
    return run_guarded(args, run_process, sys.stdout)


if __name__ == "__main__":
    sys.exit(main())
