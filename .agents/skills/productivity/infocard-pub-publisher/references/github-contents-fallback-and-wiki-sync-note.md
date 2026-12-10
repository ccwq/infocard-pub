# GitHub repo source fallback

Use when producing GitHub-repo infocards and direct raw fetches fail.

## Source collection fallback

If `raw.githubusercontent.com` or another direct raw fetch fails, do **not** stop at the first error. Prefer this ladder:

1. GitHub REST API for repo metadata: stars, forks, issues, default branch, language, license, updated/pushed times.
2. GitHub Contents API for text assets:
   - `README.md`
   - `LICENSE.md`
   - `skills/**/SKILL.md`
   - `references/**`
   - `examples/**`
   - `.claude-plugin/plugin.json`
3. Decode `content` from base64 and treat the response as the authoritative text source for layout/content extraction.
4. If the repo has a useful avatar/banner image, use `avatar_url` or a stable public asset URL, download it locally, and reference the local file in the card.

### Practical reason

Some repos are readable through the GitHub API even when raw direct reads hit TLS/EOF/SSL failures. For this class of card, the API is not a fallback of last resort; it is a normal source channel.

## Search tip

When homepage search does not surface the card by exact repo name, try a content-bearing keyword from the title or lead sentence instead. Index/search often keys off the prose the user will remember, not the repository slug.
