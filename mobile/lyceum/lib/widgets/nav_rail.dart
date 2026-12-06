import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../auth/auth_controller.dart';
import '../theme/lyceum_colors.dart';
import '../theme/lyceum_theme.dart';
import 'brand_mark.dart';

/// The left nav rail of the unfolded layout (frame 37, LYCM-145).
///
/// 68dp wide with a hairline on its right edge: the bookshelf mark on top, the
/// destinations stacked icon-over-label, the account avatar at the bottom.
///
/// Only **Library** is a destination. The frame also draws Reading and Incoming,
/// but the app has no screen for either and no frame shows one unfolded (epic
/// open question 1), so they are left out rather than shipped as dead ends.
class LyceumNavRail extends ConsumerWidget {
  const LyceumNavRail({super.key});

  static const double width = 68;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lyc = context.lyc;
    final initial = ref.watch(authControllerProvider).initial;
    return Container(
      width: width,
      padding: const EdgeInsets.symmetric(vertical: 18),
      decoration: BoxDecoration(
        border: Border(right: BorderSide(color: lyc.border)),
      ),
      child: Column(
        children: [
          const BrandMark(showWordmark: false),
          const SizedBox(height: 26),
          const _RailDestination(
            icon: Icons.grid_view_rounded,
            label: 'Library',
            selected: true,
          ),
          const Spacer(),
          Semantics(
            button: true,
            label: 'Settings',
            child: GestureDetector(
              onTap: () => context.push('/settings'),
              child: Container(
                width: 34,
                height: 34,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  gradient: LinearGradient(
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                    colors: [lyc.brass, lyc.brass.withValues(alpha: 0.55)],
                  ),
                ),
                child: Text(
                  initial,
                  style: TextStyle(
                    fontFamily: kDisplayFont,
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: lyc.onBrass,
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _RailDestination extends StatelessWidget {
  const _RailDestination({
    required this.icon,
    required this.label,
    required this.selected,
  });
  final IconData icon;
  final String label;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    final lyc = context.lyc;
    return Semantics(
      selected: selected,
      label: label,
      excludeSemantics: true,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 48,
            height: 28,
            decoration: BoxDecoration(
              color: selected ? lyc.brass.withValues(alpha: 0.18) : null,
              borderRadius: BorderRadius.circular(14),
            ),
            child: Icon(
              icon,
              size: 18,
              color: selected ? lyc.brassBright : lyc.muted,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            label,
            style: TextStyle(
              fontSize: 10,
              fontWeight: selected ? FontWeight.w700 : FontWeight.w600,
              color: selected ? lyc.text : lyc.muted,
            ),
          ),
        ],
      ),
    );
  }
}
