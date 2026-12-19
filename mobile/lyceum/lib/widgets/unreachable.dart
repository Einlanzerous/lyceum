/// What the app says when the server never answered (LYCM-172). The words are
/// the design's: the title from the library's error state (frame 5), the body
/// from the sign-in screen's unreachable card (frame 22), which unlike frame 5's
/// also covers a phone with no signal.
const kUnreachableTitle = "Can't reach the library";
const kUnreachableBody =
    "The server may be off, or this device isn't on the same network.";
