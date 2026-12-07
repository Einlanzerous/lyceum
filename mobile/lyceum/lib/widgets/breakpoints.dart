import 'package:flutter/widgets.dart';

/// Width (dp) at which the app switches to its large-screen layout: the nav
/// rail, and later the library's list + detail split (LYCM-144). An unfolded
/// Galaxy Z Fold reports about 673dp wide; a folded one about 360dp.
///
/// The rule is by width alone, so tablets and landscape phones get it too
/// (epic open question 6: the hinge position is not read).
const double kWideBreakpoint = 600;

/// True when [context]'s window is wide enough for the large-screen layout.
bool isWideLayout(BuildContext context) =>
    MediaQuery.sizeOf(context).width >= kWideBreakpoint;
