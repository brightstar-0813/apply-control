# Hand-off brief — moved

The standing brief for hand-off rows now lives in **`c:\apply-control\.claude\agents\handoff.md`**
(agent type `handoff`: the brief is that agent's system prompt, so a hand-off subagent no longer
spends a call reading it). Edit the brief there.

- Main session: spawn hand-off rows with `subagent_type: "handoff"` (see `apply-run` §3).
- If you are a subagent that was told to read this file: read `c:\apply-control\.claude\agents\handoff.md`
  and follow it.
