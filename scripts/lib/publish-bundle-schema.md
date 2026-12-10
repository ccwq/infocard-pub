# Publish bundle contract

A publish bundle is a JSON object used to validate and scope one infocard publish.

| Field | Contract |
|---|---|
| `slug` | Lowercase kebab-case; must not begin with `YYYYMMDD-`. |
| `html_path` | `docs/YYYYMMDD-${slug}.html`. |
| `meta_path` | Exactly `${html_path}.meta.yaml`. |
| `asset_dir` | `assets/img/${slug}`. |
| `manifest_path` | Exactly `${asset_dir}/manifest.json`. |
| `source_url` | Valid `http` or `https` URL. |
| `style` | Supported repository style. |
| `category` | Non-empty string. |
| `keywords` | Non-empty array of non-empty strings. |
| `wiki.raw_path` | Optional. When present, a relative path without `..` traversal. |
| `wiki.knowledge_path` | Optional. When present, a relative path without `..` traversal. |
| `repository.root` | Optional runtime-only absolute path of the primary repository checkout. The local publish gate resolves the current Git root and no longer requires a dedicated publish worktree. |
| `authoring.root` | Runtime-only repository-relative authoring directory, normally `.docs/<card>`. This is never a publication artifact. |
| `promotion.manifest_path` | Runtime-only repository-relative path to the exact promotion manifest under the authoring directory. The manifest is never included in the repository allowlist. |

Supported style identifiers are: `darkblue`, `redswiss`, `hardblue`, `main-style`, `darkgreen`, `graph-paper`, `handline`, `wood`, `black-head`, `pixelstack`, `q-style`, `paper-warm`, `white-purple`, and `color-material`.

## Allowlist

A valid bundle scopes publication changes to exactly:

1. `html_path`
2. `meta_path`
3. `${asset_dir}/**` (including `manifest_path`)
4. `_index.yaml`
5. `index.html`

The optional `wiki` block is a legacy field kept for backward compatibility with bundles authored before LLM Wiki was retired on 2026-12-10. It is not a repository path and is never included in the repository allowlist.

Authoring paths under `.docs/`, publish bundles, promotion manifests, screenshots, and other process evidence are intentionally excluded from the repository allowlist. They must be promoted through the manifest boundary before build and staging.

## CLI

```bash
node scripts/verify-bundle.js --bundle path/to/bundle.json
```

The command writes one JSON object to stdout. It exits `0` for a valid bundle and nonzero for invalid input or load errors.
