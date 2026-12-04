# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Release pull requests update this file as part of the reviewed release process.

## [0.1.2] - 2026-12-04

### Fixed

- name the repository for gh in the release job (#130)

## [0.1.1] - 2026-12-04

### Fixed

- run release npm commands outside the checkout (#128)

## [0.1.0] - 2026-12-03

The first release.

### Added

- `scene()`, the authoring API: a scene of one or more rows, each with actors, props, a
  backdrop, effects, labels, speech bubbles and sounds, yielding a timeline that is drawn
  frame by frame.
- A stick-figure rig with joints, limits and inverse kinematics, and a face that takes
  the built-in expressions.
- Built-in vocabulary written with the same public API: actions (including solo actions
  and actions that move a prop), expressions, props, backdrops, effects, and synthesised
  sounds that actions and effects play on their own.
- `define…` functions for adding your own actions, expressions, props, backdrops,
  effects and sounds, with a parameter specification an agent can read.
- The `charade` command: `check` reports problems each with how to fix it, `sheet` and
  `frame` write PNG images to look at, `render` writes an MP4 with AAC sound through the
  system's ffmpeg, and `catalog` lists the built-in vocabulary with sample images.
- Agent Skills (`charade-scene`, `charade-vocabulary`), installed with
  `npx skills add tomada1114/charade`.

[0.1.2]: https://github.com/tomada1114/charade/releases/tag/v0.1.2
[0.1.1]: https://github.com/tomada1114/charade/releases/tag/v0.1.1
[0.1.0]: https://github.com/tomada1114/charade/releases/tag/v0.1.0
