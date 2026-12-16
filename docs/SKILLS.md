# Installed Design & Engineering Skills

Project-local skills live in `.agents/skills/` (gitignored) and are pinned to the exact inspected commit SHAs listed below. Zero repository install scripts or hooks (`install.sh`, `install-hook.mjs`, `lint-hook.mjs`, `imagegen.mjs`, or `ponytail` runtime hooks) were executed.

| Skill | Source Repo | Pinned Commit SHA | Scope in PII Shield |
| --- | --- | --- | --- |
| `frontend-design` | `anthropics/skills` (`skills/frontend-design`) | `c82f95bc9d46711013adb11f692bcd915f559ce0` | Aesthetic direction, restraint, typography, and active UX copy |
| `ui-ux-pro-max` | `nextlevelbuilder/ui-ux-pro-max-skill` (`.claude/skills/ui-ux-pro-max`) | `4c3e245ba35b05be63768977a7e185acb95d77d4` | Priority-ranked UX/accessibility rules and responsive hierarchy |
| `impeccable` | `pbakaus/impeccable` (`.agents/skills/impeccable`) | `637e3adaa1adc72a38bbb80c82e1f200f239ceec` | `reference/craft-floor.md`, contrast, focus states, edge cases, polish |
| `design-taste-frontend` | `Leonxlnx/taste-skill` (`skills/taste-skill/SKILL.md`, `LICENSE`, `scripts/`) | `952435f63acece7d2fcb4b4d3c1786c1c43603e0` | Reference only (overridden by `DESIGN.md` and `NEVER USE` rules) |
| `web-design-guidelines` | `vercel-labs/agent-skills` (`skills/web-design-guidelines`) | `18e8440f8e9eebe072fe1617bf19af957e942a97` | Final Web Interface Guidelines accessibility and semantics review (`references/command.md`) |
| `hallmark` | `nutlope/hallmark` (`skills/hallmark`) | `04977e15f3dfd6ee4b74c887dac3eb52665d6c92` | Floor checks and audit only (no Hallmark theme presets applied) |
| `ponytail` | `DietrichGebert/ponytail` (`.openclaw/skills/ponytail`) | `c01848810e995f356b91dfcf5d1d24fa8c5dda67` | Minimal, focused code diffs without cutting tests, security, or accessibility |
| `unslop` | `heydamir/unslop` (`skills/unslop`, CC-BY-4.0) | `896748a3220f50b16070b065941d9abba9e9b4f3` | UI anti-slop spacing/contrast/detail audit only |

Where any skill guidance conflicts with project constraints, priority order is: `NEVER USE` rules, then [`DESIGN.md`](../DESIGN.md), then UX laws and functional motion rules, then the skill references.
