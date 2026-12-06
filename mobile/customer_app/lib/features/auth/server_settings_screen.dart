import 'package:dio/dio.dart' as dio_pkg;
import 'package:flutter/material.dart';
import 'package:salfanet_shared_ui/salfanet_shared_ui.dart' show HadramoutAuthSurface, hadramoutServerConfigured, normalizeHadramoutServer;
import '../../core/api/api_client.dart';
import '../../core/theme/feature_colors.dart';

/// Every Hadramout RADIUS install runs on its own domain, so the app can't
/// ship with one correct server baked in — this screen lets whoever sets up
/// the app point it at their operator's actual backend, and remembers it.
class ServerSettingsScreen extends StatefulWidget {
  const ServerSettingsScreen({super.key});

  @override
  State<ServerSettingsScreen> createState() => _ServerSettingsScreenState();
}

class _ServerSettingsScreenState extends State<ServerSettingsScreen> {
  late final TextEditingController _urlController;
  bool _testing = false;
  String? _error;
  String? _successCompanyName;

  @override
  void initState() {
    super.initState();
    _urlController = TextEditingController(text: hadramoutServerConfigured(ApiClient.instance.baseUrl) ? ApiClient.instance.baseUrl : '');
  }

  @override
  void dispose() {
    _urlController.dispose();
    super.dispose();
  }

  String? _normalize(String raw) => normalizeHadramoutServer(raw);

  Future<void> _testAndSave() async {
    final normalized = _normalize(_urlController.text);
    if (normalized == null) {
      setState(() {
        _error = 'أدخل عنوان خادم صالحًا، وليس عنوان المشروع الأصلي أو العنوان المؤقت.';
        _successCompanyName = null;
      });
      return;
    }

    setState(() {
      _testing = true;
      _error = null;
      _successCompanyName = null;
    });

    try {
      final probe = dio_pkg.Dio(dio_pkg.BaseOptions(
        connectTimeout: const Duration(seconds: 10),
        receiveTimeout: const Duration(seconds: 10),
        followRedirects: false, validateStatus: (_) => true,
      ));
      final res = await probe.get('$normalized/api/public/company');
      final data = res.data;
      if (res.statusCode == 200 && data is Map && data['success'] == true && data['company'] is Map) {
        final companyName = (data['company'] as Map?)?['name']?.toString();
        if (!mounted) return;
        await ApiClient.instance.setBaseUrl(normalized);
        if (!mounted) return;
        setState(() => _successCompanyName = (companyName?.isNotEmpty == true) ? companyName : 'الخادم');
        await Future.delayed(const Duration(milliseconds: 700));
        if (mounted) Navigator.pop(context, true);
      } else {
        if (mounted) setState(() => _error = 'استجاب الخادم، لكن تعذر التحقق من واجهة حضرموت راديوس.');
      }
    } catch (_) {
      if (mounted) setState(() => _error = 'تعذر الاتصال بالخادم. تحقق من العنوان والشبكة وشهادة HTTPS.');
    } finally {
      if (mounted) setState(() => _testing = false);
    }
  }

  @override
  Widget build(BuildContext context) => HadramoutAuthSurface(child: Builder(builder: _buildForm));

  Widget _buildForm(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AppBar(title: const Text('إعدادات الخادم')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            Text(
              'أدخل عنوان خادم حضرموت راديوس الذي حصلت عليه من مزود الخدمة. استخدم HTTPS أو عنوان الشبكة المحلية حسب إعدادات الخادم.',
              style: TextStyle(color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: 20),
            TextField(
              controller: _urlController,
              textDirection: TextDirection.ltr,
              enabled: !_testing,
              keyboardType: TextInputType.url,
              autocorrect: false,
              decoration: const InputDecoration(
                labelText: 'عنوان الخادم',
                hintText: 'https://radius.example.com',
                prefixIcon: Icon(Icons.dns_outlined),
              ),
            ),
            if (_error != null) ...[
              const SizedBox(height: 12),
              Text(_error!, style: TextStyle(color: scheme.error)),
            ],
            if (_successCompanyName != null) ...[
              const SizedBox(height: 12),
              Builder(builder: (context) {
                final ok = StatusColors.success(Theme.of(context).brightness);
                return Row(
                  children: [
                    Icon(Icons.check_circle_rounded, color: ok, size: 18),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        'تم الاتصال بـ $_successCompanyName',
                        style: TextStyle(color: ok, fontWeight: FontWeight.w600),
                      ),
                    ),
                  ],
                );
              }),
            ],
            const SizedBox(height: 24),
            FilledButton(
              onPressed: _testing ? null : _testAndSave,
              child: _testing
                  ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2))
                  : const Text('اختبار الاتصال والحفظ'),
            ),
          ],
        ),
      ),
    );
  }
}
