import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/lyceum_colors.dart';
import '../theme/lyceum_theme.dart';

/// The Lyceum brand lockup: the bookshelf mark + the "LYCEUM" wordmark,
/// matching the web top bar.
class BrandMark extends StatelessWidget {
  const BrandMark({super.key, this.showWordmark = true, this.size = 22});

  final bool showWordmark;

  /// Edge length of the square mark.
  final double size;

  @override
  Widget build(BuildContext context) {
    final lyc = context.lyc;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        CustomPaint(size: Size.square(size), painter: const BookshelfPainter()),
        if (showWordmark) ...[
          const SizedBox(width: 10),
          Text(
            'LYCEUM',
            style: TextStyle(
              fontFamily: kDisplayFont,
              fontSize: 16,
              fontWeight: FontWeight.w800,
              letterSpacing: 3.0,
              color: lyc.text,
            ),
          ),
        ],
      ],
    );
  }
}

/// The bookshelf mark without its tile (LYCM-143); mirrors
/// `brand/lyceum-mark.svg`. The bands and diamond are cleared out of the books
/// so they show the surface behind. The diamond is an easter egg: leave it faint.
class BookshelfPainter extends CustomPainter {
  const BookshelfPainter();

  static const _brassTop = Color(0xFFE6C07A);
  static const _brassBottom = Color(0xFFB0803A);

  /// The 100-unit-tile region the mark occupies.
  static const _view = Rect.fromLTWH(13, 15.5, 74, 74);

  static const _books = [
    Rect.fromLTWH(17, 28, 12, 50),
    Rect.fromLTWH(32, 36, 10, 42),
    Rect.fromLTWH(45, 20, 20, 58),
    Rect.fromLTWH(68, 30, 13, 48),
  ];

  @override
  void paint(Canvas canvas, Size size) {
    canvas.save();
    canvas.scale(size.width / _view.width, size.height / _view.height);
    canvas.translate(-_view.left, -_view.top);

    // A layer of its own, so clearing cuts the books and not the page.
    canvas.saveLayer(_view, Paint());
    for (final book in _books) {
      // Each book carries the full gradient over its own height, as in the SVG.
      canvas.drawRRect(
        RRect.fromRectAndRadius(book, const Radius.circular(2)),
        Paint()
          ..shader = const LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [_brassTop, _brassBottom],
          ).createShader(book),
      );
    }

    Paint cut(double width, [double opacity = 1]) => Paint()
      ..blendMode = BlendMode.dstOut
      ..style = PaintingStyle.stroke
      ..strokeWidth = width
      ..color = Colors.black.withValues(alpha: opacity);

    void band(double x, double y, double length, double width) =>
        canvas.drawLine(Offset(x, y), Offset(x + length, y), cut(width));

    band(17, 35, 12, 2);
    band(68, 37, 13, 2);
    band(68, 71, 13, 2);
    band(45, 27, 20, 1.6);
    band(45, 71, 20, 1.6);

    canvas.save();
    canvas.translate(55, 57.7);
    canvas.rotate(math.pi / 4);
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromCircle(center: Offset.zero, radius: 4.66),
        const Radius.circular(2),
      ),
      cut(1.6, 0.8),
    );
    canvas.restore();
    canvas.restore();

    canvas.drawRRect(
      RRect.fromRectAndRadius(
        const Rect.fromLTWH(13, 80, 74, 5),
        const Radius.circular(2.5),
      ),
      Paint()..color = _brassTop.withValues(alpha: 0.6),
    );
    canvas.restore();
  }

  @override
  bool shouldRepaint(BookshelfPainter oldDelegate) => false;
}
