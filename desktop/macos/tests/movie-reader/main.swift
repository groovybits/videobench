// Small native probe. MSB-first binary times and RGBA payloads go to the verifier.
import Foundation

func write(_ number: Int) {
    var bytes = Int64(number).bigEndian
    FileHandle.standardOutput.write(Data(bytes: &bytes, count: 8))
}

let args = CommandLine.arguments
let url = URL(fileURLWithPath: args[1])
do {
    let (w, h, duration) = try MovieReader.inspect(url: url)
    let decoder = try MovieReader(url: url, startUs: Int(args[2])!, endUs: Int(args[3])!,
                                  width: Int(args[4])!, height: Int(args[5])!)
    write(w); write(h); write(duration)
    while let frame = try decoder.next() {
        write(frame.timeUs)
        FileHandle.standardOutput.write(frame.rgba)
        if args.last == "cancel" {
            decoder.cancel()
            decoder.cancel()
            do {
                _ = try decoder.next()
                exit(3)
            } catch {
                exit(0)
            }
        }
    }
    if try decoder.next() != nil || args.last == "cancel" { exit(3) }
} catch {
    FileHandle.standardError.write(Data(String(describing: error).utf8))
    exit(2)
}
