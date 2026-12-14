# Performance budgets (guarded)

Initial budgets from plan §14.4. Changing or loosening any budget requires owner approval (plan §17.3); this file is guarded in CI.

| Metric                                           | Budget                                                     |
| ------------------------------------------------ | ---------------------------------------------------------- |
| Pan/zoom with 5,000 strokes on a mid-range phone | 60 fps target, never below 30 fps                          |
| Ink latency                                      | No added frames beyond the platform's own pointer pipeline |
| Readout update while drawing/moving              | Every frame                                                |
| Four-bar single pose solve (WASM)                | < 0.5 ms                                                   |
| 360-sample cycle for any fixture                 | < 50 ms                                                    |
| Drag solve step                                  | < 4 ms for fixtures                                        |
| Cold offline start on mid-range phone            | < 2 s                                                      |
