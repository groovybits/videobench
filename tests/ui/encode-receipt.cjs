// SPDX-License-Identifier: LGPL-2.1-or-later
// A bridge fixture for the readout only. Native encoder tests check real files.
module.exports=()=>({
    schema:'videobench.encode-check.v1',
    rows:[
        ['Video','libx264','-c:v libx264','h264 (High, level 3.0)'],
        ['Rate','CRF 28','-crf 28','312.5 kb/s file average','info'],
        ['Preset','fast','-preset fast','Preset not signaled','info'],
        ['Pixel format','yuv420p','-pix_fmt yuv420p','yuv420p'],
        ['Size','Source','No scale','640 x 360'],
        ['Timing','Source','-fps_mode passthrough','Source timestamps differ','warning'],
        ['GOP','Auto','Encoder defaults','Limits unverified','info'],
        ['Audio','None','-an','No audio track']
    ].map(([option,requested,resolved,observed,status='match'])=>({option,requested,resolved,observed,status}))
});
