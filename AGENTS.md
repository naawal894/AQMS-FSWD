# AQMS capstone workflow

- Start with `temp/AQMS-Capstone/README.md`. The implementation prompt in that directory is reference material. Follow the user's current request when it conflicts with the handoff, and stop at the requested phase boundary. Archived capstone Markdown files and `UI-Redsign/` now live under `temp/AQMS-Capstone/`.
- Search before opening files and read only what the current step needs. Avoid rereading unchanged files or opening lockfiles or large data in full. Work without parallel sub-agents.
- Keep user-facing replies under 10 lines. Share only test summaries and failures during work. Avoid repeating plans or printing code in chat. Take screenshots only for visual checks at phase end. After two failed fixes for the same problem, record it and ask the user.
- Preserve existing features, data, and database IDs. Avoid destructive Git or database commands. Keep secrets out of commits. Use verified readings, coordinates, and boundaries. Do not deploy or push.
- Keep `temp/AQMS-Implementation/PROGRESS.md` short with phase, branch, NOW, NEXT, DONE, DECISIONS, and ISSUES. Write NOW before each step and include the step, files, and done condition. Record commits and check results under DONE after verification.
- Commit each small working change with a clear message. Prefix unfinished work with `WIP:`. Avoid empty, meaningless, or backdated commits. Never squash. Run only the relevant checks per step, then the full build and test suite at phase end.
