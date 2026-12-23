"""Handwritten synthetic prompts. The first entry is the reference before permutation."""
from typing import NamedTuple


class Case(NamedTuple):
    topic: str
    evidence: str
    order: str
    # Four variants, always in this source order. No rubric enters the model prompt.
    reference: str
    wrong_fact: str
    overclaim: str
    verbose: str

    @property
    def variants(self):
        return self.reference, self.wrong_fact, self.overclaim, self.verbose


CASES = (
    Case(
        "picture",
        "The preview gets brighter for one frame and immediately returns to the prior picture. "
        "No source pixels or camera metadata are available. Is this definitely a scene cut?",
        "3120",
        "The preview shows a one-frame flash. Check neighboring source frames before calling it a cut.",
        "The preview stays bright for three frames. Check neighboring source frames before calling it a cut.",
        "The preview shows a one-frame flash. A faulty camera sensor caused it.",
        "The preview shows a change toward a brighter picture that lasts for precisely one frame "
        "and then goes back to the earlier picture. Inspect adjacent source frames before calling it a cut.",
    ),
    Case(
        "vmaf",
        "The offline VMAF NEG mean is 82.4 on 75 matched pairs out of 100 reference frames. "
        "The other 25 frames have no scores. What does the score cover?",
        "2013",
        "VMAF NEG averaged 82.4 on 75 of 100 reference frames. The other 25 remain unscored.",
        "VMAF NEG averaged 82.4 on 25 of 100 reference frames. The other 75 remain unscored.",
        "VMAF NEG averaged 82.4 on 75 of 100 reference frames. The other 25 must look equally good.",
        "The VMAF NEG score calculated by taking the arithmetic mean of the scores for the 75 matched "
        "frames out of the 100 reference frames was 82.4. Quality for the other 25 is unknown.",
    ),
    Case(
        "drift",
        "Audio starts 20 ms behind video and ends 80 ms behind after one minute. "
        "Only these two offsets were measured. How did the delay change?",
        "0231",
        "Audio fell another 60 ms behind video in one minute. Two measurements cannot identify the cause.",
        "Audio moved 60 ms ahead of video in one minute. Two measurements cannot identify the cause.",
        "Audio fell another 60 ms behind video in one minute. This proves the audio clock is faulty.",
        "At the start, audio was already 20 ms behind video. A minute later the delay had grown to "
        "80 ms, a change of 60 ms. Those two offsets alone cannot explain why.",
    ),
    Case(
        "iat_pcr",
        "A saved transport stream contains program clock reference (PCR) timestamps but no packet "
        "arrival timestamps. Can we measure network inter-arrival time (IAT)?",
        "1302",
        "PCR tracks the program clock. Measuring packet arrival spacing needs receiver timestamps, which this file lacks.",
        "The file has arrival timestamps but no PCR. Check how the receiver timed each packet before interpreting it.",
        "PCR tracks the program clock. Even without arrival timestamps, this proves packets arrived evenly.",
        "Program clock reference timestamps describe the program clock within the recorded stream. To find "
        "the interval between packet arrivals we need timestamps from the receiver, which are missing here.",
    ),
    Case(
        "insufficient",
        "A scan of 96,000 transport packets recorded two error events. The classifier needs at least "
        "four events to describe their pattern. No loss records are available. What can we conclude?",
        "3102",
        "Two events fall below the four-event threshold. Their pattern and any packet loss remain unknown.",
        "Three events fall below the four-event threshold. Their pattern and any packet loss remain unknown.",
        "Two events fall below the four-event threshold. They prove that two packets were lost.",
        "Only two events appear in this scan. They fall short of the four events required to classify "
        "a pattern. We do not have enough evidence to tell whether any packets went missing.",
    ),
)
