<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/wordmark-dark.png">
    <img src="docs/brand/wordmark-light.png" alt="RepBoard" width="320">
  </picture>
</h1>

**A self-hosted, open-source training log for strength and conditioning: lifting, CrossFit-style WODs and Hyrox-style racing, in one place.**

> **Status: early development.** The features below work, but there is no release yet. To try it, run the `edge` image: see the [deployment guide](DEPLOY.md). Watch or star the repository to follow along.

## Why

Most workout trackers are built for one of two things. Strength apps log sets and reps well but have no idea what an AMRAP is. WOD apps score class workouts but treat a heavy single as an afterthought, and they usually live in someone else's cloud. If you train both, you end up with two apps, or a notes field full of whiteboard text.

RepBoard is one log for both, running on your own server.

## What it does

- **Lifts with proper records**: your best for 1, 3, 5 and 10 reps on every lift, plus an estimated 1RM.
- **WODs as real workouts**: For Time, AMRAP, EMOM and ladders, with a score (a time, or rounds + reps), a time cap and Rx or scaled.
- **Conditioning inside the workout**: runs, rows, bikes and ski ergs logged in metres or calories alongside the lifting, not in a separate diary.
- **Benchmarks**: named workouts you repeat to measure progress, with your history and best result for each.
- **Yours**: self-hosted with Docker, one SQLite file, works offline in the gym as a web app on your phone, and an API and MCP server so your own tools and AI agents can log a session for you.

What it won't do: run your gym's programming or coaching. Your box already has a programme and coaches; RepBoard records what you did.

## Support

RepBoard is free. If you find it useful, you can [sponsor its development](https://github.com/sponsors/jackpenny101).

## Origins

RepBoard is a fork of [LiftTrace](https://github.com/TraceApps/lifttrace) by TraceApps, an excellent self-hosted lifting tracker, taken in a CrossFit- and Hyrox-style direction. Thanks to its authors and contributors for the foundation.

Forked on 18 December 2026 from LiftTrace's `dev` branch at commit `fe2f72c` (v1.5.0-dev04). Everything after that commit is RepBoard's, and the git history shows what changed and when. LiftTrace's own history is kept in full.

## Licence

[GNU Affero General Public License v3.0](LICENSE), the same as LiftTrace. LiftTrace's code remains copyright its authors; changes made in RepBoard are copyright their contributors.

RepBoard is an independent project. It is not affiliated with or endorsed by TraceApps, CrossFit, LLC or HYROX.
