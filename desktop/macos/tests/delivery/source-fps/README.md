# Source frame rate through Mac folder delivery

Run from the repository root on macOS with the Swift toolchain, Python 3 and the same Homebrew FFmpeg and FFprobe used by the Mac app. The generator needs libx264 and AAC.

    python3 -IB desktop/macos/tests/delivery/source-fps/probe.py
    python3 -IB desktop/macos/tests/delivery/source-fps/probe.py --require-preserved

The first command reports what the current writer does. The second also exits unsuccessfully if the variable-rate source loses a picture, repeats a picture, changes a presentation time or changes video duration with Output fps set to Source. Both check the input fixtures, the constant-rate control, the explicit conversion timeline and the selected Spanish stereo in every saved file. The test compiles the native picker and folder writer in a temporary directory. No app session or user media is needed.

## Reading the result

Each input has 150 pictures over five seconds. One runs at 30 fps throughout. The other runs at 30, 20, 50, 20 and 30 fps for one second each. Both average 30 fps. Eight complementary pairs of black and white patches encode the zero-based picture number. The test decodes each file without frame-rate conversion and pairs those numbers with the ordered video packet timestamps. This distinguishes changed timing from missing or repeated pictures.

The source has English stereo followed by Spanish stereo. The recipe selects audio index 1. A 100 ms window starting at one second checks for 880 Hz on the left and 1100 Hz on the right. The test checks the Spanish language tag independently. It does not measure the audio endpoint.

On Apple silicon with FFmpeg 8.1.1 at e63814aa the constant-rate control kept every picture and timestamp. Source on the variable file retained only 131 pictures. All 19 missing numbers fell within the 50 fps section, and 51 retained pictures changed time. Video duration was still five seconds.

Explicit 30 fps produced a regular 150-picture timeline with 20 missing numbers and 20 repeats. Converting to a fixed rate can legitimately replace pictures. The preservation requirement applies only to Source. Results can change with the installed FFmpeg version.
