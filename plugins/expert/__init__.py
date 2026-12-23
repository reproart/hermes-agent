"""An expert: another, stronger model the agent asks when it is not sure — bundled plugin with one tool.

A model that checks itself does not see the mistakes it always makes. A model of another make has other blind spots.
There is no expert, and no tool, until the user chooses a model. After Rebox (github.com/reproart/rebox).
"""

from __future__ import annotations


def register(ctx) -> None:
    from .tool import EXPERT_SCHEMA, check_expert, handle_expert, new_answer

    ctx.register_tool(name="ask_expert", toolset="expert", schema=EXPERT_SCHEMA, handler=handle_expert, check_fn=check_expert, emoji="🎓")
    ctx.register_hook("pre_llm_call", new_answer)
