# docs/updates.json, from GitHub's list of releases: what every Free-Context running reads to know
# that there is a new version (src/update-watch.ts), and what the install scripts install. Run by .github/workflows/release.yml.
def number: .tag_name[1:] | split(".") | map(tonumber);
# files: the SHA-256 GitHub computed for each binary, which install.sh and install.ps1 check.
def announce: {
  version: .tag_name[1:],
  publishedAt: .published_at,
  files: (.assets | map(select(.digest and (.name | endswith(".sha256") | not)) | {(.name): .digest[7:]}) | add // {})
};

map(select((.draft | not) and (.tag_name | test("^v[0-9]+\\.[0-9]+\\.[0-9]+$"))))
| sort_by(number)
| {
    # The newest full release, or the newest of all while there is none (as findRelease in src/update.ts).
    stable: ((map(select(.prerelease | not)) | last) // last | announce),
    prerelease: (last | announce),
    # The newest release whose notes hold the line that the "critical" box of the workflow adds.
    security: ((map(select(.body // "" | contains("**Critical security update.**"))) | last | .tag_name[1:]) // "0.0.0")
  }
