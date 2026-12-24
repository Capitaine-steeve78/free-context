---
name: review-changes
description: "Use before committing or opening a pull request: check a change for bugs, security holes and missing tests."
license: Apache-2.0
---

# Review a change

Read the whole change first (`git diff`, with the new files), then the code that calls what it
touches. A change is often right on its own and wrong for its callers.

Look for, in this order:

1. **It does something else than asked.** Compare with the request: a part forgotten, or one nobody
   asked for.
2. **Bugs.** Empty, missing or very large values; an error swallowed; two things at the same time;
   a condition the wrong way round; an old caller that still expects the previous behavior.
3. **Security.** What comes from outside and reaches a command, a query, a file path or a page
   without a check; a secret in the code or the logs; a right that is not verified.
4. **Data.** Anything deleted, overwritten or migrated that cannot be brought back.
5. **Tests.** New logic without one; a test that would still pass if the code were wrong.

For each problem, prove it before reporting it: name the input that goes wrong, or run it. Leave out
matters of taste, and what the project's linter already checks.

Report the problems from the worst to the least, each with the file and line, what happens, and the
fix. If there are none, say so in one line, with what you could not check.
