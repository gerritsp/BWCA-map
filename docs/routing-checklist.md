# Routing follow-up checklist

Baseline from the integration merge of PR #25 (`3f420d3`). Run `npm test` from the repository root to refresh the counts. A successful test run can still include known gaps.

- [ ] Investigate the remaining 48 landing sides without independent onward water access. Use the IDs printed by `node tests/test_route_coverage.js`. Retest with the landing’s own carry disabled so backtracking cannot mask a gap.
- [ ] Verify the nine estimated approaches (123:a, 261:a, 385:a, 643:b, 676:b, 814:a, 819:a, 887:b, 888:b) against current sources. Keep uncertain connections flagged for review.
- [ ] Obtain a track for the road and parking lot walk at Moose–Flash portage 879. See [source review](portage-sources.md).
- [ ] Review passability of additional perennial stream reaches, starting with those used as fallback routes. Keep unverified reaches marked and test all three stream settings.
- [ ] Benchmark initial map load and repeated long routes on a slower phone. Record timings and memory before and after changes to shoreline checks.
- [ ] Expand land-crossing and loop tests to more islands, bays and narrow channels. Repeat identical lake clicks in both directions and compare A* and Dijkstra travel times.
