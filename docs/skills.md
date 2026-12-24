🇫🇷 [Version française](../translation/fr/docs/skills.md)

# Skills and their marketplace

A skill is a short set of instructions your agent opens only when a task matches it. Everything here
happens in the Skills tab of the [dashboard](dashboard.md). On a [team server](team-server.md), an
admin does it for the whole team.

## The skills given with Free-Context

| Skill            | When the agent uses it                                                         |
| ---------------- | ------------------------------------------------------------------------------ |
| [`review-changes`](../assets/skills/review-changes/SKILL.md) | Before committing or opening a pull request.                                   |
| [`find-the-cause`](../assets/skills/find-the-cause/SKILL.md) | When a test fails or something does not work, before changing the code.        |
| [`write-a-skill`](../assets/skills/write-a-skill/SKILL.md) | When you want to turn a task you repeat into a skill.                          |

Together they cost about 85 tokens at the start of a session. They are on in a new installation. If
Free-Context was already installed, they come turned off: nothing changes for your agent until you
turn them on. One you delete does not come back.

## Following a repository

The Marketplace part of the tab shows the skills of each GitHub repository followed, three at first.
Add any public repository with `github:owner/repo`: Free-Context finds every folder with a `SKILL.md`
in it, except in hidden folders such as `.claude`. "Install" first shows the whole text of the skill:
your agent will follow what it says.

The repository is **verified**, or not:

| Repository                 | Who decides                                      | Automatic updates |
| -------------------------- | ------------------------------------------------ | ----------------- |
| Verified by Free-Context   | The list [`assets/skill-repos.txt`](../assets/skill-repos.txt) | On by default  |
| Verified by you            | You, by typing its name; on this installation only | On by default   |
| Not verified               | Nobody                                           | Off by default    |

You can change the automatic updates of each repository.

## Updates

Free-Context looks for new versions every six hours while it runs, or when you ask. Then:

- **automatic updates off**: the new version waits. You see what changes, line by line, then install
  it or skip it;
- **automatic updates on**: it installs itself three days after Free-Context first saw it. If it
  changes again meanwhile, the three days start again.

Even from a verified repository, an update waits for your agreement when:

- a script is new or changed;
- it names a site, or a package to install, that it did not name before;
- it holds characters that do not show on the screen;
- you changed the skill yourself.

These checks look at the text. They cannot tell whether an instruction is a good one: verify only the
repositories of people you trust.

The last three versions replaced are kept. Open the skill, then "Previous versions", to go back to
one. The version you left is not offered again, only a newer one.

## If something goes wrong

- A skill found to be dangerous is added to [`assets/skill-blocks.txt`](../assets/skill-blocks.txt),
  read every hour: it is turned off everywhere and cannot be turned on again.
- If someone else takes the name of a repository, nothing more is read from it: Free-Context compares
  the number GitHub gives to each repository.
- Removing a repository leaves its skills in place, without updates.

## The files

In the [data folder](dashboard.md#where-the-data-is): `skill-repos.txt` holds the repositories you
added, one per line, as `github:owner/repo number verified` (the last two are optional), and
`skill-market.json` what is installed and from where. Your agent has to ask before touching them. All
that is read comes from GitHub, without an account, and nothing about you is sent. With the variable
`CI` set, nothing is looked for.
