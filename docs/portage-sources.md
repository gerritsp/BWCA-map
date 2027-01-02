# Portage evidence and routing limits

Reviewed January 2, 2027. Numbers below are local portage numbers. The Forest Service trail ID is a separate identifier. The interactive planner applies these corrections as it loads the graph. The source lines, downloadable graph and lake search index have not been resurveyed or rewritten.

## 261 · Lower Pauness to Little Indian Sioux River · USFS 6064

[BWCA Wild’s trail account](https://bwcawild.com/MiscellaneousPage/Portages/Portage-Little-Indian-Sioux-River-to-Lower-Pauness-Lake.html) describes a roughly 150-rod walk downstream past Devil’s Cascade. The [waterfall report](https://bwca.com/index.cfm?fuseaction=maps.point_info&pt_id=4608&scode=N) puts the falls beyond the end of our 54-rod segment. A nearest-river match here could send a canoe over the falls.

Exclude the through edge on river 336. Only with estimated approaches enabled, allow the remaining walk to the Loon-side network node as a planning estimate. The node is a proxy for onward travel. It does not establish the actual landing or trail. Do not draw a trail across the gap.

## 643 · Hazel Lake to Phoebe River · USFS 7145

A [trip report](https://bwca.com/index.cfm?fid=54&fuseaction=bwca_routes.trip_report&trid=7468) identifies a 144-rod carry between Hazel and the river toward Knight. [Paddle Planner](https://www.paddleplanner.com/tools/portage.aspx?portid=645) also describes a river landing but gives a shorter length. Keep our 144.3 rods. The mapped endpoint is about 44 m from river 2400. Only with estimates enabled, bridge that gap as an approach and follow the river toward the existing junction. Exclude both centerline shortcuts back to Hazel. The landing and passability of the rocky reach are uncertain.

## 879 · Moose to Flash · USFS 5213

[BWCA Wild’s May 2024 account](https://bwcawild.com/MiscellaneousPage/Portages/Portage-Moose-Lake-to-Flash-Lake.html) describes the trailhead, road and parking lot. Use the mapped entry 25 access on the matching Moose Lake GUID instead of the nearest shoreline. Budget about 260 rods for the trail and another 100 for the walk. This connection stays available by default. The planner marks the endpoints of the untraced walk and charges the selected carry rate, with only one transition. Check permit restrictions separately.

## Rechecking the map

Run `npm test`. The coverage test removes each landing’s own carry before looking for onward water access. Use the expandable list on Coverage to inspect any flagged end. A marker shows the recorded endpoint, not a verified put-in. The possible trailhead group matches the opposite end of a carry used by an entry attachment. Avoid inferring a missing lake connection from this test alone.

The review flags remain in place. Recheck the sources and endpoint IDs after a hydrography refresh. Remove a runtime exception when a field track or updated official geometry establishes both landings and the continuous route between them.
