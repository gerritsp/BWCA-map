# Routing follow-up checklist

Baseline from the integration merge of PR #25 (`3f420d3`). Run `npm test` from the repository root to refresh the counts. A successful test run can still include known gaps.

- [ ] Investigate the 50 landing sides without independent onward water access. Use the IDs printed by `node tests/test_route_coverage.js`. Retest with the landing’s own carry disabled so backtracking cannot mask a gap.
- [ ] Verify the seven estimated approaches (123:a, 385:a, 676:b, 814:a, 819:a, 887:b, 888:b) against current sources. Keep uncertain connections flagged for review.
- [ ] Check the approximately 41 m approach at Moose–Flash portage 879 against independent landing information.
- [ ] Review passability of additional perennial stream reaches, starting with those used as fallback routes. Keep unverified reaches marked and test all three stream settings.
- [ ] Benchmark initial map load and repeated long routes on a slower phone. Record timings and memory before and after changes to shoreline checks.
- [ ] Expand land-crossing and loop tests to more islands, bays and narrow channels. Repeat identical lake clicks in both directions and compare A* and Dijkstra travel times.
