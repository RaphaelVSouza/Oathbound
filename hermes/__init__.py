from pathlib import Path

from hermes_yaml import safe_load

from .advisor_nudge import make_hook


def register(ctx):
    ctx.register_hook(
        "transform_tool_result",
        make_hook(lambda: ctx.get_config("advisor_nudge", True)),
    )
    skills_root = Path(__file__).resolve().parent / "skills"
    for skill_file in sorted(skills_root.glob("*/SKILL.md")):
        text = skill_file.read_text(encoding="utf-8-sig")
        if not text.startswith("---\n"):
            raise ValueError(f"Missing skill frontmatter: {skill_file}")
        header, end, _ = text[4:].partition("\n---\n")
        metadata = safe_load(header) if end else None
        if not isinstance(metadata, dict):
            raise ValueError(f"Invalid skill frontmatter: {skill_file}")
        ctx.register_skill(
            name=skill_file.parent.name,
            path=skill_file,
            description=metadata.get("description", ""),
            frontmatter=metadata,
        )
