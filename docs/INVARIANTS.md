# Mathematical invariants and boundaries

YepBD's semantic model comes from supported RTL syntax. The visual projection, masks, placement and routing do not change that model. The following guarantees concern defined subproblems, not arbitrary SystemVerilog elaboration or a globally optimal diagram.

## Interval connectivity and direction evidence

Packed selections are closed integer intervals. Two selections overlap exactly when `a.low <= b.high && b.low <= a.high`. A whole-net endpoint is treated as an unbounded interval. With sorted starts and ends, the number intersecting `[l,h]` is `count(start <= h) - count(end < l)`: any interval ending before `l` necessarily starts before or at `h`. Two binary searches suffice, without iterating bits. Equal-range fan-out has a linear fast path. Votes exclude the same port and never become electrical direction declarations.

The interval sweep sorts by left endpoint and retains a frontier whose right endpoint is maximal. Within a component, connect each interval to the frontier only when they overlap. For any particular bit `b`, if the newly visited interval contains `b` and some previous interval contains `b`, the frontier also contains `b`: its left endpoint is no larger than the new left endpoint and its right endpoint is at least that of every prior interval. By induction the forest preserves connectivity of endpoints containing each bit, not merely connectivity of the aggregate overlap graph. Sorting costs O(n log n); same-range fan-out is O(n). Distinct physical slices remain separate routing buckets.

A whole-interface attachment is identified by its canonical static object path, not its type. Known modports are views of that object. The display's shared-object hyperedge has unknown electrical roles; it does not short scalar members together. Dynamic indices, unsupported nested paths and invalid selections are not verified object identities. Masks only filter this projection.

## Placement

Kosaraju's two traversals partition the visual flow graph into strongly connected components in O(V+E). Contracting them gives a DAG; longest-path relaxation in topological order ranks it (with a visual cap of 30). Feedback remains in the same component. This is placement, not a statement about temporal RTL behavior. Neutral edges contribute to ordering but not flow direction.

For straight edges between two fixed ordered layers, crossings equal strict inversions of the target order after sorting the source order; ties at either endpoint do not count. A Fenwick tree counts these in O(E log E). This is a node-order proxy, not the actual number of orthogonal wire crossings. Barycentric sweeps retain the best evaluated ordering.

For small layers (up to 10 nodes; bounded total diagram size), define C[u,v] as the crossing contribution when u precedes v, with all other layers fixed. Every ordering has cost equal to the sum of those pairwise contributions. The recurrence `D[S] = min over v in S of (D[S minus v] + sum of C[u,v] over u in S minus v)` follows by choosing the last vertex; induction on subset size proves the conditional optimum. For each subset S remove its lowest bit u and store the vector of incoming sums for S by adding row u to the vector for the smaller subset. Each transition then reads one sum. The dynamic program takes O(k 2^k) time and space after pair costs are computed. To break ties, the sum of same-layer edge spans equals the sum of edge-cut weights over proper prefixes, because an edge contributes once for each cut between its endpoints. This adds a second exact additive objective to the same recurrence. Each accepted layer change improves the lexicographic local objective.

For fixed block orders, a whole-column vertical translation minimizes the sum of absolute differences between connected block centers at a median. Doubled coordinates keep half-cell centers integral; testing the neighboring integer shifts attains the discrete minimum. Two bounded coordinate-descent sweeps do not increase that center-distance objective. This is not a globally optimal placement or a guarantee of zero crossings.

## Routing and navigation

The existing bounded A* searches direction-aware grid states with nonnegative costs. For a fixed single-goal search with unchanged occupancy, the lower bound adds the minimum unavoidable axis changes to Manhattan distance times the least step cost. Ignoring signs and obstacles, a single required axis pays for entry and exit axis mismatches. Two required axes need one switch plus a second when both constrained ends have equal axes. At the goal the incoming edge already pays the terminal turn. Prepending any legal step to a relaxed continuation gives a relaxed walk, proving consistency by the triangle inequality. Thus if a goal is reached before budget exhaustion, the least-cost path in that search graph is found. Net-tree construction, route order, finite search bounds, and multi-net routing are heuristic. Impossible/unavailable routes are reported, not drawn through block bodies. Tests compare single-goal A* against independent Dijkstra and validate obstacle avoidance, terminals and separate routing groups.

Source ranges are half-open UTF-16 intervals. A lexical module must be unique in the selected document. A binding is selected only when its matching projected signal is unique; otherwise generated/instance ambiguity is retained. The source snapshot, revision and offset bounds must agree before navigation. A line-start index locates closed-document diagnostics by binary search (CRLF, LF and CR supported). Old revisions cannot publish current-looking diagnostics. These checks are not a transactional snapshot of an entire external filesystem.

## Verification

`npm test` compares interval/range evidence with exhaustive enumeration, SCC ranks with transitive closure and longest-path relaxation, exact ordering with permutation enumeration, median alignment with integer enumeration, and routing with independent shortest-path tests. These are regression and property checks, not a formal proof of every line of implementation. Full SV type/sizing rules, preprocessing, dynamic references, instance-specific nested elaboration and some interface/array constructs remain outside the supported subset. The module-definition diagram uses its default parameters. Uncertain constructs must remain uncertain.

## Stable bottom terminal banks

For a fixed visible node and mask state, the bottom pin spans are computed from full labels even when labels are hidden. The width, height, pin order, anchors, and reserved below-block clearance are independent of the bottom collapse flag. Thus the deterministic router receives the same graph and geometry on collapse or expand. Collapse is not a mask and cannot change the electrical model. Other section toggles can change geometry and trigger rerouting.

Placement reserves four base grid cells plus one per visible bottom pin below the block whenever horizontal spans are within ordinary side clearance. The conflict relation is symmetric even though the required vertical gap belongs to the upper block. This provides additional distinct escape tracks and prevents the known stacked-bank bottleneck; it is not a global feasibility theorem for arbitrary drawings.

The renderer attempts a bottom-first routing plan and, only on incomplete routing, bounded alternate plans with fresh occupancy. Each plan is internally consistent: successful branches must avoid closed body rectangles, and distinct routing groups may cross only at perpendicular straight segments (shared bus leads retain their existing special handling). The retained plan has no fewer routed branches than the first attempt. Unavailable branches are counted and marked at their affected pins; no unsafe placeholder line is drawn.

## Nested interface paths

Walk the explicitly selected hierarchy, not all descendants. At each step, resolve a unique child declaration in that scope and consume exactly its declared array dimensions. A known modport selects a view of that leaf object. Indices are canonicalized using the binding scope's constant environment; bounds use the declaration's parent environment. Scope indices are cached by definition and constant environment. The walk is finite because each step consumes at least one path component.

A nested object key is the entire canonical static path. Equality of keys, not prefix overlap, identifies a shared visual hyperedge. Hence `vif.channels[0]`, `vif.channels[0].bfm` and `vif.channels[1].bfm` are distinct. A known scalar field or invalid selector cannot be a verified interface object; a typed explicit static binding to such an unresolved path is represented by a separate neutral source-reference edge, not an electrical net. Missing or partial definitions retain typed evidence with uncertainty. Dynamic selectors do not assert a constant identity. Nested member electrical elaboration remains conservative and incomplete; the view must not infer directions or merge members based on a shared interface type.

## Version 2.0

A worklist visits every reachable type in the supported default-parameter hierarchy once. A finite set of type names guarantees termination on cycles. Each file is parsed independently and cached against its full text and macro configuration. Explicit compilation sources have priority during fallback discovery. Ambiguous definitions remain unresolved. The discovery limits are 4000 files and 48 million UTF-16 units. This analysis does not flatten arbitrary instance-specific elaborations, execute package functions or preprocess textual includes.

The routing objective is lexicographic. Maximize successful branches, minimize perpendicular crossings, then minimize summed branch lengths. A vertex with h horizontal and v vertical straight-through groups contributes h*v crossings. Each direction mask is stored once per group, so repeated trunks do not multiply crossings. The selected plan minimizes this tuple among evaluated candidates only. Additional complete-plan orders are evaluated through 200 requests, including a short-span order through 100. Larger diagrams retain the bounded bottom-first solver and failure retry.

From 12 branch requests, the webview sends geometry to a dedicated local worker. A replacement cancels the previous worker and only the active job may publish. A synchronous fallback handles environments without workers. The last four eligible completed plans use exact serialized inputs. Hit testing, highlight, pan and zoom do not call the planner. The initial creation of SVG elements and block placement still use the webview thread.

## Version 2.1

Outside the subset solver budget, two sweeps compare disjoint adjacent pairs with alternating parity. Swapping adjacent vertices preserves every other pair order. The exact change in the layer crossing score is therefore the difference of the two strict inversion counts for that pair. Each accepted swap decreases the score. This does not guarantee global optimality.

Within one routing group, union closed collinear intervals before the x sweep. At equal x, process horizontal starts, vertical queries, then horizontal ends. A perpendicular intersection has degree at least three exactly when one segment contains the point in its interior. Endpoint corners stay unmarked. For m input segments and k perpendicular intersections the range tree uses O(m) auxiliary storage and O((m+k) log(m+2)) time, independent of wire length. Occupancy during A* still uses unit grid edges.
