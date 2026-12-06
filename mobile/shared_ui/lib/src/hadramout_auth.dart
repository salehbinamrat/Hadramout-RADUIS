import 'package:flutter/material.dart';

const hadramoutBrand = Color(0xFF800018);

String? normalizeHadramoutServer(String raw) {
  final text = raw.trim();
  if (text.isEmpty || RegExp(r'\s').hasMatch(text)) return null;
  final candidate = text.contains('://') ? text : 'https://$text';
  final uri = Uri.tryParse(candidate);
  if (uri == null || !['http', 'https'].contains(uri.scheme) ||
      uri.host.isEmpty || uri.userInfo.isNotEmpty || uri.hasQuery ||
      uri.hasFragment || (uri.path.isNotEmpty && uri.path != '/')) {
    return null;
  }
  final host = uri.host.toLowerCase().replaceAll(RegExp(r'\.+$'), '');
  if (host.isEmpty || host.endsWith('.invalid') || host == 'invalid' ||
      host == 'salfa.my.id' || host.endsWith('.salfa.my.id')) {
    return null;
  }
  try {
    return uri.origin;
  } on StateError {
    return null;
  }
}
bool hadramoutServerConfigured(String value) => normalizeHadramoutServer(value) != null;
String hadramoutServerLabel(String value) {
  if (!hadramoutServerConfigured(value)) return 'إعداد الخادم أولاً';
  final host = Uri.tryParse(value)?.host ?? value;
  return 'إعدادات الخادم • $host';
}

/// Scope RTL and burgundy branding to authentication during staged localization.
class HadramoutAuthSurface extends StatelessWidget {
  const HadramoutAuthSurface({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) {
    final base = Theme.of(context);
    final light = base.brightness == Brightness.light;
    final scheme = base.colorScheme.copyWith(
      primary: hadramoutBrand, onPrimary: Colors.white,
      surface: light ? Colors.white : base.colorScheme.surface,
    );
    final style = (base.filledButtonTheme.style ?? const ButtonStyle()).copyWith(
      backgroundColor: WidgetStateProperty.resolveWith((states) =>
        states.contains(WidgetState.disabled) ? scheme.onSurface.withValues(alpha: 0.12) : hadramoutBrand),
      foregroundColor: WidgetStateProperty.resolveWith((states) =>
        states.contains(WidgetState.disabled) ? scheme.onSurface.withValues(alpha: 0.38) : Colors.white),
    );
    return Theme(
      data: base.copyWith(colorScheme: scheme, filledButtonTheme: FilledButtonThemeData(style: style)),
      child: Directionality(
        textDirection: TextDirection.rtl,
        child: DecoratedBox(
          decoration: const BoxDecoration(gradient: LinearGradient(
            begin: Alignment.topRight, end: Alignment.bottomLeft,
            colors: [Color(0xFFB91F3C), Color(0xFF800018), Color(0xFF48000E)],
            stops: [0.0, 0.28, 0.66],
          )),
          child: child,
        ),
      ),
    );
  }
}
