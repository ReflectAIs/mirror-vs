# Upstream sources

This pack merges two skills. Both licenses are kept alongside it.

## unslop

- Repository: https://github.com/heydamir/unslop
- Commit: `896748a3220f50b16070b065941d9abba9e9b4f3`
- License: CC-BY-4.0 (see `LICENSE-UNSLOP-CC-BY-4.0`)
- Author: Damir Sokolovsky ([@heydamir](https://x.com/heydamir))
- Integration: body, references and scripts copied unmodified into Part 2 of `SKILL.md`.

## immersive-section

- Repository: https://github.com/DanteboIz420/immersive-section-skill
- License: Immersive Section License (see `LICENSE-IMMERSIVE-SECTION`)
- Author: Oversight Supply (https://supply.madebyoversight.com)
- Integration: body copied unmodified into Part 1 of `SKILL.md`.

## Merge

`SKILL.md` is the only merged file: the two bodies are concatenated under one
frontmatter, with headings demoted one level so each part nests under its own
`# Part` heading. The `references/` and `scripts/` folders are the unslop
originals, unchanged.
