---
name: find-the-cause
description: "Use when a test fails or something does not work: find the real cause before changing the code."
license: Apache-2.0
---

# Find the cause

Do not change the code before you can explain the failure.

1. **See it fail.** Run the smallest command that shows the problem, and read the whole message: the
   first error matters more than the last. If you cannot make it fail, say so and ask for what is
   missing.
2. **Find where it goes wrong.** Follow the wrong value back to the place where it is first wrong.
   What changed recently (`git log`, `git diff`) and a similar case that works are the fastest leads.
3. **Say the cause in one sentence**: "X happens because Y". Then test that sentence with one check
   that could prove it false: a print, a smaller case, one value changed. One idea at a time.
4. **Fix the cause where it is**, not where it shows. Look for the other places that have the same
   mistake.
5. **Prove it.** A test that failed before and passes now, then the tests around it.

After three fixes that did not work, stop: the idea behind them is probably wrong. Say what you know,
what you tried, and what you would check next.

Never make a failure disappear by skipping the test, catching the error silently, or waiting longer.
