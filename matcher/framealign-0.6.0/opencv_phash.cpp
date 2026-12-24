// SPDX-License-Identifier: LGPL-2.1-or-later
#include <opencv2/img_hash/phash.hpp>
#include <algorithm>
#include <cstdint>

// The only ABI is a packed grayscale tile in and eight bytes out.
// No C++ object, exception or allocation crosses the boundary.
extern "C" int framealign_opencv_phash(const std::uint8_t* tile, int w, int h, std::uint8_t* dst) noexcept {
    try {
        cv::Mat gray(h, w, CV_8UC1);
        std::copy_n(tile, w * h, gray.ptr<std::uint8_t>());
        cv::Mat result;
        cv::img_hash::pHash(gray, result);
        if (result.type() != CV_8UC1 || result.total() != 8 || !result.isContinuous()) return 1;
        std::copy_n(result.ptr<std::uint8_t>(), 8, dst);
        return 0;
    } catch (...) {
        return 2;
    }
}
