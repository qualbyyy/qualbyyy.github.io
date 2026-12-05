# Icons Quick Reference for qualbyy.bio

All project SVG icons are saved locally in:
`/home/qualbyy/.gemini/antigravity/scratch/bio/icons/`

## Primary Icon Repositories (for finding new icons)

1. **General UI, Concepts & Abstract Metaphors**:
   - **Source**: [Lucide Icons](https://lucide.dev)
   - **CDN / Raw Path**: `https://raw.githubusercontent.com/lucide-icons/lucide/main/icons/<name>.svg`
   - **Styling**: `stroke="currentColor" stroke-width="1.5"` (or 1.75), `fill="none"`.
   - **Use cases**: Devices, tools, interface actions, games without minimalist official logos.

2. **Brands, Services, Social & Programming Languages**:
   - **Source**: [Simple Icons](https://simpleicons.org)
   - **CDN / Raw Path**: `https://raw.githubusercontent.com/simple-icons/simple-icons/develop/icons/<slug>.svg`
   - **Styling**: `fill="currentColor"`.
   - **Use cases**: Telegram, GitHub, Steam, Python, Rust, Arch Linux, etc.

3. **Fallback & Public Domain Vectors**:
   - **Source**: [SVG Repo](https://www.svgrepo.com) (filter by "Monochrome" / "Line") or Wikimedia Commons.

## Aesthetic Constraints for qualbyy.bio:
- **Style**: Quiet paper theme (warm cream background, thin brown/sepia outline, e.g. `#4A3B32`).
- **Forbidden**: Multi-colored 3D icons, gradients, emojis, heavy filled silhouettes when next to line icons.
- **Coloring**: Always support CSS `currentColor` (strip hardcoded `#000` / `fill` / `stroke` where necessary).
