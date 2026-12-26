# FrameAlign

Christi Kennedy · [Ensomnia Labs](https://ensomnia.net/lab/)

**1.1.0 · Check distant partial replays before scoring**

With `--guard-replays`, FrameAlign checks whether part of a moving scene appears again across a long edit. It can withhold those uncertain pairs. Replays shorter than six pictures can still pass. The optional C library provides a versioned header, static and shared libraries, and pkg-config metadata.

Rust library and command-line tool for locating corresponding pictures across video edits. The matcher can withhold ambiguous pictures. A skipped picture alone cannot establish a deletion or a blend. Check coverage before comparing quality scores.

## Review gaps and recover picture sequences

Keep content matching on. Run `framealign --gap-spans master.mov copy.mp4` to inspect unmatched intervals. With the default tracker and usable timestamps on both inputs, `likely_pairs_unscored` lists the two frame indices and hash distance for each suggestion. The original gaps, accepted pairs and scores stay unchanged.

When a tracking prediction fails briefly, the tracker can wait up to two pictures for confirmation before widening its search. In [completed files](#conditional-file-recovery), timing and picture evidence can support a short sequence between accepted pairs. Repeated pictures and inconsistent clocks can still leave gaps.

## Tracking and regional recovery

For short, equal-length recordings with different moving graphics, `--sadd --file-recovery --regional-recovery` can use independent picture detail above the graphics when the ordinary searches yield no matches. Repeats and ambiguous pictures can remain unpaired. To compare default tracking with FFmpeg, build [ffmpeg-phalign 1.1.0](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v1.1.0) against this core and use `framealign=cli_defaults=1` on identical 8-bit working pictures.

## Compare trusted input positions

Use `framealign --alignment off master.mov copy.mp4` only after independently verifying frame-for-frame correspondence. Equal frame counts or timestamps alone are insufficient. The CLI pairs by index, reports assumed positions and unmatched tails, and claims no recognized matches. An internal drop shifts later comparisons. For positional quality scoring use `framealign --vmaf --alignment off` with the corresponding patched FFmpeg.

## Optional OpenCV pHash experiment

Install system OpenCV 4 with the contrib `img_hash` module, a C++17 compiler and `pkg-config`. Check that `pkg-config --modversion opencv4` succeeds.

```sh
cargo build --release --locked --features opencv-phash --bin framealign
target/release/framealign --opencv-phash --phash mean64 reference.mov candidate.mp4
```

For a control, repeat the command without `--opencv-phash`. Both passes use the same 32×32 luma tiles. The selected Rust threshold method still determines low-contrast eligibility. OpenCV supplies the 64-bit fingerprints for tracking, texture recovery, scene checks and reported distances. In JSON, `phash` records `opencv64` and `phash_gate` records the Rust method. Search bounds and distance thresholds stay unchanged.

To isolate the resize step, replace `--opencv-phash` with `--opencv-native-luma`. OpenCV then resizes the source-sized 8-bit Y plane. Each decoder still supplies the ordinary tiles for eligibility, image checks and any reconstructed common-aperture pass. The report labels this mode `opencv64-native-luma`. It assumes limited range (16–235) on each side. Declare full range with `--left-range full` or `--right-range full` as needed. Use fixed-size YUV, width 32–8192 pixels, height up to 8192 and at most 35,389,440 pixels per picture. Regional modes retain their existing limited-range YUV420p requirement.

Both options are off by default. Standard builds and WebAssembly require no OpenCV. The switch affects the native CLI only.

## 0.4.0 · Previous native benchmark

Build this checkout with `cargo build --release --locked`. The optional regional pass can use a longer view of motion in compressed recordings and recover ordered pairs when field timing has been reversed. Rebuild the FFmpeg `framealign` filter with the same Rust source to use both changes. [Development evidence and limits](https://github.com/groovybits/ffmpeg-phalign/tree/main/benchmark/experiments/studio04).

Across [386 fixed comparisons](https://github.com/groovybits/ffmpeg-phalign/blob/1cf06802838c06a83dd5d06029620431906cd1d7/benchmark/experiments/studio04/RESULTS.md), the CLI and the Rust-backed FFmpeg filter recovered 22,840 of 33,719 eligible pairs (67.74%), up from 20,412 (60.54%). They kept every previously correct pair with no wrong or duplicate pairs observed in either input order. On the 210 evaluation cases alone, coverage rose from 58.16% to 63.77%. These results cover optional regional recovery on short files. Browser previews, live inputs and the C `phalign` filter have separate behavior.

## Beta 10

Use FrameAlign 0.3.0-beta.10 with [ffmpeg-phalign 0.2.0-beta.10](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v0.2.0-beta.10). The matcher, defaults and native scoring limits are unchanged from Beta 9. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.10/suite.json) for exact revisions.

The separate [VideoBench experiments](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.10/EXPERIMENTS.md) runner uses this CLI to compare a master with its encodes. On Mac or from the command line, repeat saved runs, select a clip or the whole file, and compare H.264 and HEVC settings. Check the [native VMAF profile](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.10/NATIVE-VMAF.md) before scoring.

## Beta 9

Pair FrameAlign 0.3.0-beta.9 with ffmpeg-phalign 0.2.0-beta.9. This release adds an optional quality report and keeps Beta 8 picture matching unchanged.

Use `framealign --vmaf -o quality.json reference.mp4 encode.mp4` for the matched native quality profile. This option requires separate local tools including Python 3, FFprobe and the paired FFmpeg build with libvmaf. Use `--vmaf --help` for input limits. It scores only accepted pairs. Check the reference and candidate counts against the pair list. The matching library and its ordinary CLI modes do not require Python.

## Beta 8

Optional pair limits, gap spans, timeline events and clock runs report what happened without changing the default pair selection. Beta 8 pairs with ffmpeg-phalign 0.2.0-beta.8. The matcher is unchanged from [the Beta 6 core](https://github.com/groovybits/framealign/tree/26c4d359c6f228cec0539eafc472d73630e3e8db). The browser capture changes live in VideoBench. See [the fixed benchmark](https://github.com/groovybits/ffmpeg-phalign/blob/19363470a2092dee390c783d71be6defa2ca12b8/benchmark/experiments/beta6/RESULTS.md) for the last released results.

## Regional recovery

Use the same suite version for both tools. This option is disabled by default. It is intended for short, completed files. The [FFmpeg adapter](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v1.1.0) links the selected Rust implementation at build time. See the [generated comparisons and their limitations](https://github.com/groovybits/ffmpeg-phalign/blob/research/regional-checks/crate-test/MULTI.md).

### Same-clock picture changes

Enable `--sadd --file-recovery --regional-recovery` for decoded local files. The Rust-backed FFmpeg filter calls the same code with `framealign=file_recovery=1:regional_recovery=1`. This pass runs only with 12–256 pictures on each side, matching counts, regular and consistent time steps, and no accepted pair off the diagonal. A constant start time difference is allowed. The existing decoded pixel limit still applies.

The pass samples the center in four quadrants, avoids persistent edge graphics and checks brightness-normalized picture structure and color. In the original check, each picture in a group of three must fit its proposed partner better than nearby alternatives on either deck. For both transitions, the changes must agree in multiple quadrants. Weaker movement must also beat competing times. Static backgrounds and a common lower crawl alone cannot supply that evidence. Replays, existing locks and earlier vetoes remain protected. Reported distances are still the original full-picture Hamming distances.

Weak motion between adjacent compressed pictures can still leave a useful pattern over a longer interval. Where motion agrees on both odd and even steps, the matcher checks four or eight pictures on either side. At least two regions must support the change on each side. The proposed picture must beat nearby alternatives in both directions and survive a search for distant copies. This check cannot extrapolate beyond a clip boundary.

If both the existing map and the same-index proposals are empty, the matcher can check for swapped field timing on 24–256 decoded pictures spaced 16–20 ms apart. It requires alternating motion and two unambiguous reciprocal matches per exchange. Emitting both would reverse time on one output, so the matcher keeps only the earlier picture from the smoother sequence and its partner. This operates on the supplied pictures without deinterlacing them.

With `--guard-chroma`, one-sided color evidence at a shared file boundary can reject the first or last two pairs when four consecutive interior checks agree on the same direction and channels. A gap interrupts the check. This rule can withhold a pair, never create one.

These checks operate on decoded 8-bit 4:2:0 pictures. Use a separate normalized analysis copy and select original frames by their indices when the source format must be preserved. The browser uses sampled thumbnails and has separate accuracy limits.

### Filling gaps at double or half rate

The native CLI and the FFmpeg bridge use the same optional regional pass. Three consecutive accepted pairs must describe two intervals at the same 1:2 or 2:1 cadence. Only interior integer slots are considered. Both decks must have at most 256 pictures. The check skips irregular clocks, disagreement over elapsed time, explicit rejections and possible replays. A new pair cannot extend the search.

For each proposed pair, compare each center with the previous and next picture on both sides. The luma difference projected toward each alternative must stay below one quarter of that step in at least five of nine moving regions and across the grid. The sampled pictures must also have correlation above 0.98. If both clips have matching black side bars throughout, the nine local votes can be taken inside the visible image. Whole-picture correlation, the overall margin and the color check still apply. The output retains the original pixels and timestamps. This does not turn on a live scan.

### Additional regional checks

The field-order check looks for alternating motion at field rates around 50 or 60 pictures per second. It can withhold three to seven isolated matches within seven picture times when motion across two steps still agrees. A full 25-picture window and regular timestamps are required. A rejection leaves a gap. No picture is reordered or substituted. Use the exact pair map to see which pictures reach downstream metrics.

For regular short files with no initial pairs or spatial corrections, the matcher can compare changes into and out of each picture. Each change must win in both directions, with a clear lead over other times. At equal rates, at least five nearby centers must agree on one offset. At double rate, three centers must agree, with a stronger lead. Each proposed picture must lie less than a quarter of a step toward either adjacent picture along the measured direction of change. This fallback is limited to 8–256 pictures per input, equal or double rates and at most 134,217,728 cell comparisons. It skips flat or ambiguous transitions. All checks use already decoded pictures.

With `--regional-audio`, a 2:1 conversion with three or more consistent late or early picture matches can gain support outside those matches. Sound must agree around the proposed time and motion must agree before and after it. The timing check compares two fast frames per slow frame. A shared soundtrack alone cannot establish a picture match. This is bounded file analysis. It does not establish continuous live synchronization.

```sh
cargo build --release --locked
target/release/framealign --regional-recovery --file-recovery --trace-gaps a.mkv b.mkv
target/release/framealign --regional-audio --trace-gaps a.mkv b.mkv
target/release/framealign --regional-clock --trace-gaps a.mkv b.mkv
```

Choose one regional option. All three turn on the enhanced mean64, temporal, SADD, texture, blend, context, overlay, replay and chroma checks. They include relock unless you select conditional file recovery. Use `--regional-recovery` for pictures alone. With `--regional-audio`, both files need a first audio track of at most 12 seconds, decoded to 48 kHz mono. Local audio anchors can change the second guess. With `--regional-clock`, you assert that the effective presentation timestamps share a common origin. Equal frame numbers or equal nominal frame rates do not establish this.

The original regional search tries at most two guesses per undecided position within 64 pictures. Both directions must agree, with no crossing or replacement of an existing pair. A moving patch must match better than the neighboring pictures on both sides. The replay check compares regional luma and chroma over four pictures, looking back up to 96 frames for another occurrence. A persistent local mark can distinguish two takes. A separate check withholds one-sided changes in small overlapping regions. The two-guess search leaves prior blend and color conflicts in place. New pairs can have whole-picture distances above eight. Eight applies only to the first pass.

That search needs three nearby transitions on the locked path. Each transition needs coherent rising and falling luma in all four quadrants or strong changes in both color planes at the same locations. A second veto projects the difference between pictures onto their common temporal derivative. It checks the current picture and the median of up to five neighboring positions. The thresholds are experimental. They can reject useful matches under exposure shifts and mixed cadence. A clip with too little motion or no reliable initial path receives no additions.

Two cadence checks can restore an otherwise withheld proposal. At a steady rate, the nearest first-pass pairs must bracket the candidate within eight frames on each side at the same index offset. Seven pictures provide motion evidence at native resolution and in 2×2 luma averages. At a constant 2:1 conversion, at least four first-pass pairs must agree on the same sampling phase. Nine positions on the slower deck are checked against intervening fast pictures. The support radius can span 128 fast pictures in this case. Neither check expands the search or bypasses replay, detail or prior conflict checks.

When a delivery alternates two source ticks with one, a retained neighbor can leave a faint trace in the proposed picture. A third check follows the moving color samples over seven delivered pictures. It requires local agreement between brightness and both color channels, a reliable correspondence at the neighboring picture and consistent motion on each side. A veto increments the temporal phase count. It never replaces an existing first-pass decision.

On the 16 cadence controls this removed six modified assisted additions while preserving all 80 correct additions. Fifteen modified additions and one ambiguous occurrence remain, in addition to errors already present in the first pass. These are development cases. Inspect the actual pairs before scoring. The internal regional decoder keeps microsecond timestamps to handle fractional start offsets without rounding distinct packets to the same nominal frame tick.

The last stage reviews pairs that were already matched before regional recovery. The original pairs stay in place while searching so their removal cannot introduce a replacement. On locally steady clocks, the review compares motion at three spatial scales in a compact region. Strong color evidence needs a seven-picture window. A faint luma and color signal needs thirteen pictures, with votes on both sides and local noise checks on each vote. The method can miss dispersed motion, cadence changes, luma-only edits and weak mixtures. It remains experimental.

For more dispersed motion, the review also tracks distinct moving regions in a 4×4 grid. It uses a seven-picture window centered on the original match. The two files can have different start times. Relative presentation times map delivered pictures to source pictures, allowing up to two skipped source pictures per step. The source cadence must remain locally steady. A conflict with nearby matches, missing context or too much noise prevents this check from withholding the pair.

At least three tracks must show the same directional imprint with supporting votes before and after the match. The same channel test and donor direction must also pass at a majority of the seven centers on the same source deck. Only independently locked centers can vote, and there must be support on both sides. This protects against isolated compression artifacts but can miss short blends. The check can reject some luma-only or color-only blends. It cannot prove a frame is a blend. Compression may also create a directional error, and a highly compressed genuine blend can look clean. Inspect the exclusions and coverage before drawing quality conclusions.

The multi-region check now distinguishes a patchy prediction echo between two strong exposures. On an almost fully locked, steady path it tests newly changing samples where the opposite temporal neighbor agrees with the center. Both surrounding exposures must leave a consistent imprint in brightness and color. Only a much weaker, uneven central imprint can cancel this particular warning. The compact-region review is independent. This is a heuristic and does not identify an encoder's prediction mode.

An excluded pair appears in `regional.initial_withheld` as two zero-based indices. The original distance and `regional_motion` reason appear in `possible_mixtures`, with `possible_mix` gaps on both sides. The Rust library returns the exclusions separately in `regional::Review::initial_withheld`. Callers should apply them after merging any accepted additions.

### Automatic picture normalization for sparse maps

The same regional options now make an additional comparison when fewer than half the pictures in the shorter deck are initially locked. Both decks must have equal dimensions of at least 96×64, 12–256 pictures each, lengths within 25% of the shorter one and steady intervals of at least 8 ms within a 1.5 ms spread. The ordinary decoder, pixel budget and format limits still apply. This comparison can work without an initial lock. No extra decoder or live path is involved.

Eight probes near the ends estimate one change per clip. The matcher tries a shared level and contrast mapping, persistent border differences such as a ticker, or a centered horizontal aperture change. It can ignore at most 40% of the comparison grid. For a crop, both ends must independently prefer the same side and margin over the uncorrected view and the runner-up. This is a matching aid for already decoded 8-bit limited-range inputs. It does not recover lost bit depth, interpret HDR transfers or transform the delivered output.

For this bounded retry, a 24×16 signature competes against every picture on the other deck. An interior candidate and both neighbors need distinct reciprocal matches. The two endpoints of a single bracketed deletion have a separate check below. Full-resolution checks measure residual noise, movement and the direction of the difference on all three planes. A consistent phase bias, including a repeating pattern every two to eight pictures, can suppress the whole retry. A qualifying interior center needs at least two other qualifying centers on the same offset within five ticks. Existing locks and ordinary additions keep priority. A separate aperture test below may reconsider a motion-consensus warning on that exact coordinate. All other mixture and chroma vetoes stand. The CLI and in-process FFmpeg filter use the original picture indices, timestamps and whole-picture hash distances. The graph forwards original pixels, including all visible graphics and level changes, to downstream filters.

#### Checking a cropped picture against a resized picture

A pan can leave a directional error when the decks show different parts of the same scene. Only a centered horizontal crop that already produced distinct reciprocal candidates can trigger this check. Each end refines the margin in sixteenths of a luma sample. They must agree within a quarter pixel. The refined view must remove at least three quarters of the squared luma error. Timing must remain stable across the clip, including periods with alternating signs.

The matcher rebuilds comparison thumbnails for the overlapping picture, then checks temporal mixtures, competing repeats and moving color again. A separate fit compares the center with the preceding and following pictures, accounting for brightness, contrast, position, horizontal scale and sharpness. Both the whole luma field and its detailed regions must show sufficiently little evidence of either neighbor. Weak motion and ill-conditioned fits keep the warning. The optical model estimates contributions of neighboring pictures. It cannot identify the encoder operation that caused a difference.

A faint, nearly symmetric trace in both fits can come from resampling an edge. For those cases the matcher tests spatial curvature two pixels away as well as one pixel away. The wider fit needs a smaller residual contribution from each neighbor. A directional trace cannot use this retry. It also requires at least 8,192 detail pixels and 8,192 smoother pixels in **each** quadrant, after excluding a two-pixel rim. For example, the 256×144 benchmark pictures cannot trigger this path. The comparison uses up to five additional full-width luma scan lines and bounded thumbnail data.

#### At a single deletion

When a crop and an edit coincide, the previous and next picture on one side of the cut can be different in the two files. The matcher looks for a single jump consistent with the deck lengths, equal starting positions and equal remaining lengths. It requires reciprocal picture evidence on each endpoint, two local anchors among the three positions before and after the gap, and no conflict with the existing path. Both endpoints must pass the common-picture checks.

For each endpoint, the wider fit tests three possible contributors separately. These are the neighboring picture in the intact run, the picture across the cut, and the immediately adjacent picture that exists only in the longer file. Both endpoint fits must pass before the matcher can propose the cut. The usual replay, mixture and color rules still apply when merging proposals. This test only covers the two surviving pictures beside the deletion. It never reconstructs or scores the missing pictures.

#### Checking previously accepted cut endpoints

After merging the additions that passed earlier checks, the same Rust code can flag a first-pass pair as a possible blend. It considers only one jump between two offsets consistent with the frame counts, with at least two matches on each side. The closest accepted positions may be up to six frames apart on the shorter deck. Both ends of the clips must agree on the automatic crop. The next picture on the shorter deck has to fit the candidate across the cut with less than one quarter of the squared error of the deleted neighbor.

The test fits all three neighbors together. A single positive contribution must exceed 0.5% and twice the magnitude of either competing contribution in the full interior, the detail pixels and two diagonally opposite quadrants. For this veto the 8,192-sample minimum for each of smooth and detailed pixels applies across the picture. The stricter per-quadrant counts for accepting new pairs still apply. Insufficient evidence leaves the first-pass decision unchanged. The estimate can miss blends confined to one part of the frame.

This check operates on 12 to 256 pictures per side, a length difference at most a quarter of the shorter deck and closely spaced frame intervals of at least 8 ms with at most 1.5 ms variation. It reuses the two-radius fit and a five-line buffer. It cannot add matches. Rust callers should run `Review::screen_splice` after merging accepted additions and before removing `initial_withheld`. Both command-line and FFmpeg regional paths do this automatically.

In Rust, `regional::Review::aperture_checked` is a subset of `added` that passed the extra checks. The CLI and filter reconsider a `motion_consensus` warning only when both exact indices agree and both sides still carry that warning. The final JSON removes restored coordinates from `possible_mixtures`, records the corresponding additions and retains the original hash distances. The graph reports the remaining `prior_vetoes`. No new command-line switches are needed. The original decoded pixels, color and timing still go to the output pins.

The JSON `regional` object lists the accepted additions as zero-based index pairs, along with the mode, acoustic anchor count and replay, motion support, detail, temporal phase and prior veto counts. Final pairs, distances, step sizes and gaps describe the resulting map. A high count of accepted pairs does not establish accuracy. Errors may survive both passes. Inspect repeats and modifications before using scores.

Use two constant-size, equal, even, limited-range 8-bit YUV420p inputs with strictly increasing timestamps. Each dimension must be at least 32. Each input is limited to 2,048 pictures and 134,217,728 decoded pixels, whichever comes first. Use separate short excerpts at HD resolutions. The CLI decodes full pictures and thumbnails together using FFmpeg's Y4M and stacking filters. Set `FRAMEALIGN_FFMPEG` to the paired build as needed. Decoded frames remain in memory for this pass. It is unsuitable for live streams, playlists and pipes.

#### Isolated timing conflicts

With regional recovery enabled, a short line of initial matches can be withheld when both streams point to a different moment. Only isolated runs of three through seven consecutive pairs qualify. Another surviving initial lock or merged regional addition within four frames on either side protects the run. Later program timing proposals do not participate.

For each pair, compare six consecutive changes in decoded luma with the changes one frame earlier and later on each input. Each vote needs four neighbors before and after on both sides. The spread of the frame intervals must be at most one millisecond. Both alternative comparisons must favor the same relative shift, score at least 0.50 in cosine similarity and beat both the current and opposing offsets by at least 0.05. A current chroma score of 0.25 or more that beats both alternatives by 0.05 protects the run. Every pair must vote for the same shift.

The CLI lists the withheld zero-based coordinates in `regional.time_conflicts`. Neither side is redirected. FFmpeg counts these conflicts in `detail_vetoes` and omits them from the output pictures. A comparison can be empty. Treat this as missing evidence, with no quality score for the interval. Equal hash values alone cannot resolve near-static scenes.

#### When a gap contains a replay

The opt-in regional pass checks whether a run that looked unique also appears inside a longer unmatched interval on the same input. It reviews the merged initial and regional map once, before optional cadence recovery. If one deck has at least six more unmatched frames than the other between locks or at an endpoint, six-picture sequences in that gap can challenge an existing match up to 96 positions away.

The two occurrences must be disjoint. Their relative clocks can vary by at most two milliseconds. The comparison averages luma over a grid of at most 64 by 36 cells and checks that each pair of pictures agrees within four luma levels RMS. Five transitions must have mean cosine similarity of at least 0.70, including at least 0.40 at each end. Both sequences need motion. A nearby offset that explains the signal equally well protects the original match. The check skips inputs over 256 pictures. Shorter repeats, stills, altered occurrences and longer gaps may go undetected.

Withheld coordinates appear under `regional.repeat_gaps` and count toward `replay_vetoes`. Both CLI and FFmpeg leave the conflicting matches unscored. This strict rule can discard a plausible time match because it has more than one occurrence. Neither neighboring clocks nor the length of a hole supply additional matches.

#### When a blend recurs

The opt-in regional pass reviews the admitted pairs after the replay check and before cadence recovery. It compares the residual between the two center pictures to the average residual one frame earlier and one later. This cancels a constant or linearly drifting difference. It then measures how much of that excess points along the change from the earlier picture to the later one, using both inputs and 2×2 luma averages. The center difference itself must point the same way. Differences in the two neighbors alone cannot disqualify identical centers.

The [implementation](regional/temporal_mix.rs) looks for seven consistent observations spaced two to twelve pictures apart. It also permits one interruption between the first and last observations across eight slots. Each excluded picture has to pass its own test. Quiet intervening observations and a stable measured time offset are required. It examines at most 85 center positions per window, plus their immediate neighbors. This is a bounded file check. The first and last pictures lack two neighbors, and irregular, faint or heavily compressed blends can escape it.

A second measurement uses complete 16×16 tiles with at least eight luma levels of RMS motion. It requires at least five such tiles covering at least 1/32 of the picture. This helps when background noise hides a blend in a moving subject. The whole picture, including partial edge tiles, still needs four levels of RMS motion, a projected excess of 3% to 11% of the motion and a center projection of at least 2% in the same direction. Each view must establish its own recurring pattern before it can exclude any pairs. A third view averages four neighboring 2×2 cells into each complete 4×4 block before measuring the residual and motion. This can cancel fine encoder noise. It needs at least 16 blocks and must agree with the whole picture on direction, motion, excess slope and the direct center test. All three views share the pixel pass and time limit.

When a quiet interval gives way to movement, lower-motion pictures can establish the timing of a forward blend. The full-picture check needs seven consistent observations in up to ten slots with at least two strong centers. The outgoing change must have at least twice the energy of the incoming change. The projected difference has to point toward the deck with less fine detail. Observations below the four-level whole-picture motion floor normally support timing only. A center with two to four levels of RMS motion can be withheld when at least three complete 16×16 tiles independently agree. Their positions must cover at least two rows and two columns. Each needs eight levels of RMS motion, at least 6% direct projection and 0.40 correlation of the excess difference with motion, in the same direction as the whole picture. Overall correlation must reach 0.30, the projected excess must stay between 3% and 11%, and the curvature and texture checks must agree or tie. Such a center never supplies either of the two strong anchors. The same 85-center limit applies. This extra check is directional in time and symmetric under swapping inputs.

An additional test removes the previous and following residual terms one at a time. Both remaining projections must still agree with the full residual. This helps distinguish center evidence from a neighbor that drives the entire result. On a rising sequence, two complete tiles with eight levels of motion and a third with six levels can support a quiet center when these separate checks agree at both scales. The tiles still have to span multiple rows and columns. In a regular sequence, a weaker interior pair needs three eight-level tiles, a consistent whole-picture projection, and strong observations immediately before and after it at the same spacing. That interior check never adds a vote to the sequence. Both tests reuse the existing samples, timing and memory bound.

A prediction cycle can make a clean frame look like a repeated blend. All three views check the second temporal difference after subtracting its projection along the motion. They compare the direction of the remaining change to the difference in fine detail within 2×2 cells. If these signs disagree on two thirds or more of the supporting observations, that window cannot exclude any pairs. This is a consistency check. A strong prediction artifact can still hide a blend or cost a clean frame.

The CLI reports the excluded zero-based pairs in `regional.temporal_mixes`. Both endpoints become `possible_mix`. These are a subset of initial or phase vetoes, depending on how the pair entered the map. Count each once. Both FFmpeg outputs omit these pairs. A surviving match can still contain a blend.

#### When a moving ticker disagrees with the program

In opt-in regional mode a scroll can identify the wrong picture after an edit. If motion is concentrated across the bottom quarter on both decks, the matcher tests whether the upper picture supports a single internal deletion. It subtracts the stationary image separately for each deck and compares the two possible diagonals. Both sides must support the cut with a clear margin. For each original lock the lower strip must favor that lock while the picture above favors the competing position. This check can only withhold an accepted pair. It never grants a match based on the upper picture alone.

The check uses the existing 32×32 luma thumbnails, at most 256 frames per deck, at least 16 on the shorter side, similar steady frame intervals and a length difference no larger than a quarter of the shorter file. It requires six or more pictures on each side of the proposed cut. Multiple edits, other overlay positions and equal-length offsets are outside this model. The CLI lists coordinates in `regional.ticker_conflicts` and marks both endpoints as `conflict`. They are separate from suspected mixtures. Matching program time still does not establish identical graphics for quality scoring.

#### Recovering program time above different tickers

A separate pass in `--regional-recovery` can add matches when both pictures carry a broad moving strip near the bottom and the strips differ. It estimates any horizontal crop using the top three quarters. The left and right halves of this area must independently locate the same single deletion. Each candidate must beat every competing picture in both directions on each half. At least three nearby positions on the same side of the deletion, including the candidate, and three quarters of each run must support that timing.

Each half needs enough moving detail to check for blends. A further check compares the remaining error with the difference between neighboring pictures. A small shift in the same direction across many moving blocks can reveal a blend after compression. Near the cut the check considers both the adjacent source frame and the next retained frame. Compact luma or chroma disagreements outside the strip can also stop a match. Only open distant or ambiguous positions are eligible. Earlier matches and replay, blend, flat-picture and conflict warnings remain protected.

Within an uninterrupted run, an extra check looks at the effect of rounding an 8-bit blend. A one-percent contribution from the previous or next picture can move an integer sample by one level when the two values differ by about 50. The check removes the smooth trend in the luma error and looks for that step in each temporal direction. Only strong evidence with many samples can veto a new match. Compression can erase or mimic this pattern. A surviving match is still an estimate.

Smooth prediction error can also point away from a donor while a smaller, rounded contribution points toward it. For this case the matcher checks whether the two temporal directions have positive but clearly different step strengths. It fits both neighbors together to distinguish a rounded jump from a smooth change. The stability check groups residuals in 16×16 regions of the sampled picture so adjacent pixels do not each count as independent evidence. If evidence is sparse, singular or inconsistent, this additional check abstains. It only vetoes new ticker proposals. It uses decoded luma and the existing neighbors and does not require encoder metadata or a fixed GOP.

For weaker steps the matcher follows 16×16 patches from the program area into the immediately preceding and following pictures. It estimates how differences in sharpness, horizontal alignment and compression along those tracks affect the current comparison. It checks the potential blend at the original pixel location, where the neighboring exposure would have been added. Two fits must agree on one dominant neighbor, with evidence spanning at least 16 regions and one twelfth of the grid. The extra check skips cuts, endpoints and frames without an initial rounding signal. It can still miss weak blends and withhold clean pairs. It adds processing time on this opt-in path, with no additional decoded frame lookahead.

This pass needs at least 128×96 pixels, 16–128 frames per input, steady cadence and one internal gap of at most a quarter of the shorter length, with at least six frames on each side. It can leave low-motion shots unanswered. The CLI lists these additions in `regional.ticker_added`, a subset of `regional.added`. Distances still cover the entire picture. FFmpeg sends both original decoded frames, including different graphics, to downstream quality filters.

## Comparing recordings at different frame rates

Build the current source with `cargo build --release --locked`. For completed local recordings, opt in to frame reuse with

```sh
framealign --sadd --file-recovery --rate-map --gap-spans source.mov delivery.mp4
```

One picture from the slower recording can match consecutive pictures on the faster clock. An index can therefore repeat on one side of `pairs`. Use `left_gaps` and `right_gaps` to count unmatched pictures. A gap can reflect normal downsampling. The number of rows alone cannot tell you how many different source pictures were matched.

The matcher checks both clocks, compares luma and chroma thumbnails around the predicted time, and looks ahead across up to 32 slower pictures. It preserves earlier matches and checks for surplus copies across adjacent runs. A long freeze can leave the whole disputed run unscored. `rate_added` lists the extra zero-based coordinates in the full map before `--max-pairs` limits the output. A metric computed over every emitted pair will weight repeated pictures more than once.

This pass is for steady rates roughly 4% apart through 4×, up to 4,096 pictures per input in the CLI. It needs usable presentation times and distinguishable picture evidence. With missing or irregular clocks, equal rates or unsupported ratios, it leaves the original map intact. Omit `--rate-map` for one-to-one tracking. Regional and cadence recovery are separate modes. For the Rust library use `align_rate_frames` on up to 2,048 pictures per side.

## Conditional file recovery

With `--sadd --file-recovery`, the CLI can report `matching_holds` for completed clips with up to 4,096 pictures per side. Consecutive copies of one Y/Cb/Cr thumbnail form a run. Both inputs must contain the same ordered sequence of distinct runs and at least one transition. Each record gives zero-based, end-exclusive `left` and `right` ranges, a `shared` picture count and `extra` counts in left, right order. These are picture counts. Different frame rates can also change them.

When every run length and relative timestamp agrees, the matcher can pair ambiguous textured copies by position. The CLI records these additions in `resolved_left`. If a hold lasts longer on one tape, the range tells you how many extra copies it contains. Identical pictures cannot establish which copy was inserted. A single unchanging slate cannot establish an alignment. Existing matches and warnings are preserved.

Build this checkout with `cargo build --release --locked`. The registry command below installs the earlier bridge.12 profile. For two completed local files run

```sh
target/release/framealign --phash mean64 --temporal --sadd --check-mixes --recover-overlays \
  --texture --blend-guard --context --guard-replays --guard-chroma \
  --file-recovery reference.mkv candidate.mp4
```

This opt-in mode requires `--sadd` and excludes `--relock`, `--global`, stdin, URLs and common playlist extensions. Omit both recovery options to keep ordinary tracking. Use only on completed regular files. The CLI cannot detect an ongoing write. The Rust entry point `align_file_frames` takes decoded file samples and `Options { relock: false, ..Options::enhanced() }`. Calling it declares both files complete. Existing `align_frames` options are unchanged.

For completed files with color checks, the matcher also revisits ambiguous pictures using the original 32 × 32 luma and chroma samples. Between two matching offsets it checks short gaps of up to two pictures. With two candidates, swapping them must increase total error. At a cut, each side can keep a different offset. A stable run of four accepted pairs can support another run of four or more reciprocal winners, including before the first lock. Repeated thumbnails, conflicting evidence, excessive error or timing drift can still leave a gap. This check uses the existing distance limit. Times alone cannot establish a match.

For the separate index retry, a gap needs four unmatched pictures on each side, or a shorter shared interval with one side extending beyond the search radius. The optional second pass builds the reciprocal sequence index once on existing descriptors. It does not reopen the media. The JSON field `file_recovery` reports `local` for no index retry, `unchanged` for an identical map, `withheld` for a rejected retry and `recovered` for accepted additions.

* A short sequence can recenter a search with a reciprocal identical pooled grid. Added pairs must also agree on the 8 × 8 colors and a compact signature of the 32 × 32 gray, Cb and Cr planes. Agreement on thumbnails cannot prove pixel identity.
* A previously locked run of eight pairs with differences across all quadrants of all three planes permits the existing four-picture sequence search. A new nonidentical run needs eight consecutive pairs with distributed differences. The guard withholds new pairs whose largest luma discrepancy exceeds twice the median peak on their contiguous run. It leaves existing pairs alone. These tests can miss edits or withhold good pictures.
* The extra thumbnail buffer is capped at 4,096 pictures per input (12 MiB each). Larger comparisons only use the stricter descriptor check. File retries must preserve each previous match and distance. There is no exhaustive all-pairs search. An incorrect continuous track can leave no trigger. Unrelated content can trigger a fruitless retry.

## Command line

Install FFmpeg and ffprobe on PATH for file decoding. The library operates on decoded data without an FFmpeg runtime dependency.

```sh
cargo install framealign --version '=1.1.0' --locked
framealign --phash mean64 --temporal --sadd --check-mixes --recover-overlays \
  --relock --texture --blend-guard --context --guard-replays --guard-chroma \
  reference.mkv candidate.mp4 -o matches.json
```

## Optional audio and A/V timing

```sh
framealign --audio-align reference.mkv candidate.mp4
framealign --av-align reference.mkv candidate.mp4
framealign --audio-fingerprints reference.mkv
framealign --audio-fingerprints reference.mkv candidate.mp4
```

Audio is optional. These commands use the first audio stream in local files and analyze up to 12 seconds per input as 48 kHz mono. A positive lag means later sound in the candidate. A/V timing measures a change relative to a reference. A changing video delay can leave this value unknown. Acoustic anchors are timing proposals only. The CLI reports alignment and diagnostics. Use the [matched FFmpeg filters](https://github.com/groovybits/ffmpeg-phalign/blob/0c3cae55c67f82d3e70e29184126ca17e893f970/AUDIO.md) for downstream picture quality scores.

## Rust library

```toml
[dependencies]
framealign = "=1.1.0"
```

Call `framealign::align_frames` with each input’s packed thumbnails and presentation timestamps in microseconds. Each thumbnail contains 32 × 32 bytes of full-range gray followed by separate 32 × 32 Cb and Cr planes. Provide one timestamp per thumbnail. The limit is 2,048 pictures per side. This is a bounded batch API. The optional enhanced settings correspond to the command above.

[Audio API and limits](https://github.com/groovybits/framealign/blob/43bd22f5d0003c923c0f7919eaceef6b473cfd98/AUDIO.md) · [CLI and examples](https://github.com/groovybits/framealign/blob/43bd22f5d0003c923c0f7919eaceef6b473cfd98/README.md#run-the-five-second-demo) · [FFmpeg integration](https://github.com/groovybits/ffmpeg-phalign/blob/0c3cae55c67f82d3e70e29184126ca17e893f970/BRIDGE.md) · [Research limits](https://github.com/groovybits/ffmpeg-phalign/blob/0c3cae55c67f82d3e70e29184126ca17e893f970/BLEND-METRICS.md)

Copyright (c) 2026 Christi Kennedy. LGPL-2.1-or-later.

## Recovering one picture from two repeated deliveries

On this research branch, try `framealign --cadence-recovery --file-recovery a.mp4 b.mp4` on two completed local files with up to 2,048 frames per side. The library entry point `align_cadence_frames` uses enhanced tracking with eager relock, equivalent to omitting `--file-recovery`. The option is off by default. Pair the CLI with an FFmpeg build from the same research revision.

A 24 to 30 fps conversion can give one original picture two plausible destinations. The matcher looks for three holes spaced four pictures apart on one side and five on the other, with regular presentation times and uninterrupted matches between holes. Either input order works. The timing test only locates a candidate. Both copies must pass perceptual hash and Y/Cb/Cr similarity checks. The residual of each copy must have a small projection along motion toward **both** neighboring originals. A weak blend can look close while still pointing at one neighbor.

Only ambiguous positions qualify. Other warnings and all earlier matches stay in place. Accepted copies cannot become evidence for more matches in this pass. The JSON field `cadence_added` lists zero-based pairs. It selects the first of two qualifying deliveries to represent one original. The extra copy remains a gap and receives no quality score. Adjacent pictures with little motion, heavy compression and missing timing can leave genuine repeats unmatched. A successful match cannot establish which of two indistinguishable copies was created first by an encoder.

## Starting without a lock on low-motion 4:5 footage

On the research branch, combine `--regional-recovery --cadence-recovery` to try a first match on two short completed files. Add `--trace-gaps` for unscored timing suggestions. The same-size limited-range YUV420p and memory restrictions of regional recovery apply. This extra search requires a slower side of 16–128 pictures, a faster side of 20–160 deliveries, steady clocks near 4:5 and nearly equal durations. It runs only on an empty map of ambiguous positions with no competing replay, exposure or chroma decisions.

The matcher estimates the shift and repeat phase from clear Y/Cb/Cr thumbnail votes. It requires support on both sides of a timing suggestion. The first pass needs clear thumbnail votes on five consecutive originals. Only originals with a single delivery qualify. At full resolution, the algorithm checks the change that an integer-rounded one-percent contribution from either neighbor would produce. Both color planes get separate timing checks. A persistent direction across the sequence can veto every proposed score. The normal exposure, replay and chroma screens run on the provisional map before acceptance.

If that pass cannot propose a balanced set, a stricter full-resolution check can revisit a weak thumbnail vote at the outer edge of the five pictures. The center and both immediate neighbors must agree, with at least four clear thumbnail votes in total. Every delivery must favor its expected source, with at least a 25% reduction in full-picture squared YUV error against each adjacent original. The candidate also needs strong changes of both signs against both neighbors. A capped count of those changes weights each picture in the sequence bias test. This fallback leaves existing matches intact.

`cadence_added` identifies accepted pairs. A tier-one `gap_hints` row is for review only. A blend can preserve a plausible time while invalidating exact picture identity. A hint never becomes a VMAF input. Empty output remains valid when evidence is weak. Use the paired research filter build to compare results.
