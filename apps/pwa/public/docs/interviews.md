# Interactive Interviews

Markdown2 embeds **Cognotik Interview** directly inside documents so you can author interactive questionnaires, technical decision matrices, timed quizzes, and polls that run 100% locally in a sandboxed frame.

## Markdown Shorthand (`interview`)

Use a fenced `interview` block with `.interview.md` syntax:

```interview
---
title: Release Readiness Decision
mode: decision
---

## q1: Roll out to a 5% canary before full production? [single, required, other]
> Peak traffic is 12k req/s; rollback takes under 60 seconds.

- ( ) Yes — 5% canary for 1 hour [id:canary, recommended] -- Catches regressions early with bounded blast radius.
- ( ) No — direct 100% rollout [id:direct]

## q2: Which post-deploy checks must pass automatically? [multi, required]
- [ ] Error rate < 0.1% [id:errors, recommended]
- [ ] P99 latency < 250ms [id:latency, recommended]
- [ ] Synthetic checkout smoke test [id:smoke]
- [ ] None of the above [id:none, exclusive]

## q3: Any release notes or caveats for the on-call engineer? [freeform]
```

## Canonical JSON (`interview-json` / `application/vnd.cognotik.interview+json`)

You can also embed full `schemaVersion: "1.0"` JSON for timed quizzes, conditional `showIf` branching, and weighted personality polls:

```interview-json
{
  "schemaVersion": "1.0",
  "id": "quick-check",
  "title": "Quick Markdown2 Knowledge Check",
  "mode": "quiz",
  "settings": {
    "scoring": { "showImmediateFeedback": true }
  },
  "questions": [
    {
      "id": "q1",
      "type": "single",
      "prompt": "Where do interactive interview blocks execute inside Markdown2?",
      "required": true,
      "options": [
        { "id": "sandbox", "label": "In an opaque-origin sandboxed iframe with zero network access" },
        { "id": "server", "label": "On a remote backend server" }
      ],
      "answerKey": {
        "correctOptionIds": ["sandbox"],
        "points": 10,
        "explanation": "Every interview widget runs locally inside an opaque-origin sandboxed frame."
      }
    }
  ]
}
```
