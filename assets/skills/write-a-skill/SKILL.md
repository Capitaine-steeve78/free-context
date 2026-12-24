---
name: write-a-skill
description: "Use when the user wants to turn a repeated task into a skill: write a short, clear SKILL.md."
license: Apache-2.0
---

# Write a skill

A skill is a text an agent reads at the right moment. It is worth writing when the same explanations
come back, not for something the agent already does well.

1. **Ask what the agent gets wrong without it**, and for one real example. Write only what fixes that.
2. **Write the description first.** It is read at every session, so keep it to one sentence, and it
   decides alone whether the skill is opened. Say when to use it, with the words the user would use:
   "Use when…".
3. **Write the steps** as short orders, in the order they are done. Give the exact command rather than
   its description, and say why when a rule could look odd. Say how to know the work is finished.
4. **Put long details in other files** (`references/…`), and say in the steps when to read each.
5. **Read it as someone who knows nothing of this conversation**, and remove what does not help them.

The format:

```markdown
---
name: lowercase-with-hyphens
description: "Use when …: what it does."
---

The steps.
```

No password, key or personal data: everyone who gets the skill reads them.

Show the text to the user. They add it in the Free-Context dashboard, Skills tab, "New skill".
