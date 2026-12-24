# Reviewing Python code

## 1. Know the yardstick first

- The project's coding rules, decision records, `requires-python`, the ruff and type-checker
  configuration. If you cannot see them, ask for them or say that you reviewed against the defaults.
  If the sources of the oldest Python disagree (`requires-python` and the CI matrix or the image),
  say so and review against the older one.
- What the change is for. Review the change; mention an old problem only if the change makes it worse
  or depends on it, and mark it as old.
- A rule of the project that you would not have chosen is still the rule. Code that follows it is no
  finding: a result object instead of exceptions, reST docstrings, module-only imports, `camelCase` in a
  code base that has it.

## 2. Pass one: defects

Go through the path of every error, every resource and every piece of shared state.

| Look at | Ask |
| --- | --- |
| Each default argument | Is it a list, dict, set or other mutable object, shared by every call? |
| Each lambda or inner function created in a loop | Does it use the loop variable later, when the loop has moved on? |
| Each `except` | Is the error handled, translated with `from`, re-raised or logged with its traceback? Or does it end in `pass`? Is it bare, or `BaseException`? |
| Each `finally` | Does it `return`, `break` or `continue`, losing the exception? |
| Each loop over a list, dict or set | Does the body add to it or remove from it? |
| Each `open`, socket, lock, connection, executor | Is it in a `with` that releases it, on every path (`with sqlite3.connect()` does not close)? Does the code close only what it opened? |
| Each text file opened | Is `encoding=` given? Before 3.15 the default is the locale's, and on 3.15 UTF-8 mode can be turned off. |
| Each file other programs read | Can they see half of it? Can an earlier result be overwritten that should survive (`os.replace`, or `exists()` before it)? What does a failure after the publication change? |
| Each clean-up after a failure | Does it remove only what this run created? Does one failed removal stop the rest, or replace the first error? |
| Each exit code of a program that checks something | Can a crash (1) be taken for "checked and wrong"? Is the verdict printed before everything it rests on has succeeded? |
| Each length read from a binary file | Is it checked against a limit before the read, and against what was read? Is a limit's origin stated? |
| Each coroutine | Does it call something that blocks: `time.sleep`, `requests`, a sync driver, heavy CPU work? |
| Each `create_task` | Is the task kept and awaited? Is `CancelledError` swallowed anywhere? |
| Each attribute used by two threads | Which lock protects it, everywhere? |
| Each `subprocess`, SQL query, `eval`, `pickle`, `yaml.load`, path from input | Can outside data change the command, the query, the code or the path? |
| Each parser of outside data | Is it the parser of the format, with a size limit, and are the fields checked after it? `ast.literal_eval` is no parser for outside data: a short input can exhaust memory or the stack. |
| Each conversion of outside text | Does `int()`, `float()` or `\d` accept more than the format allows? Does an `isinstance(x, int)` let `True` through? |
| Each exception message and log line | Does it quote outside data: a request body, a token, personal data? |
| Each arithmetic on money | `Decimal` throughout, never mixed with `float` (`Decimal * float` raises `TypeError`)? |
| Each datetime | Aware or naive? Are both compared? |
| Each slice, `range` and index | Is the last element, the last batch, the empty input handled? |
| Each `is` | Is it used for `None`, `True`, `False` or a sentinel only, not for a string or a number? |
| Each `strip`, `lstrip`, `rstrip` with an argument | Does the author think it removes a word? It removes characters. |
| Each class attribute | Is it a mutable object that instances change? |
| Each name from the standard library | Does it exist in the oldest Python the project supports? |

## 3. Pass two: interfaces

- Can a caller swap two arguments, pass a positional `True`, ignore a failure, or misread what is
  returned?
- Does the function return one type? Does `None` mean "absent", and only that?
- Do the annotations tell the truth: `Any` where a type is known, a `cast` that hides a bug, an
  `# type: ignore` without a code?
- Does the function do one thing? Does its name say it?
- Is there a class, a base class or an abstraction that one function could replace?
- In a `.pyi` stub: does every name, parameter, default and overload match the module, and is every
  re-export written `import X as X` or listed in `__all__`? A stub needs no bodies and no docstrings;
  the questions of pass one about resources and errors do not apply to it.

## 4. Pass three: style

Only what the project's rules say, or, where they say nothing, the defaults of the skill. One finding
per pattern, with the places listed, not one per line. Leave out what the formatter fixes; say "run
the project's formatter" once, and name ruff only where the project uses it.

Not findings: a choice the project made, a line the change did not touch, taste ("I would name it
differently"), and modernization of old code the change does not need.

## Report

```markdown
## Review: <what was reviewed>

Yardstick: <the project's rules and config / the defaults of python-style, because ...>

### Defects
1. `path/file.py:42`: <what happens, with the input that triggers it>. Fix: <the change>.
   Rule: <project rule / PEP / ruff code / default of python-style>.

### Interface
...

### Style
...

Not checked: <what you could not run or see: tests, mypy, the caller of X>.
```

Few findings, or none, is a valid result. State that the code was checked and what was not.
