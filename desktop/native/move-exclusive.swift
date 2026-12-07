import Darwin

guard CommandLine.arguments.count == 3 else {
    exit(64)
}

let source = CommandLine.arguments[1]
let target = CommandLine.arguments[2]
if renamex_np(source, target, UInt32(RENAME_EXCL)) == 0 {
    exit(0)
}

let failure = errno
if failure == EEXIST {
    exit(17)
}
if failure == EXDEV {
    exit(18)
}
perror("rename")
exit(1)
