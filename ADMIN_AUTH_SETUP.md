# إعداد التحقق الآمن من دخول المشرف

## ما الذي يفعله الإصلاح؟
- يحافظ على Neon Managed Better Auth وتسجيل دخول الطلاب الحالي.
- يتحقق الخادم من JWT عبر Neon JWKS باستخدام EdDSA، ثم يقرأ صلاحية المشرف من public.app_profiles.
- يشترط دور admin و is_super_admin=true والبريد الإداري المعتمد.
- لا يثق في الدور القادم من المتصفح ولا يغيّر جداول neon_auth.

## إعداد Cloudflare Pages المطلوب
في مشروع Pages افتح Settings → Variables and Secrets → Production، وأضف:
- الاسم: DATABASE_URL
- القيمة: PostgreSQL connection string لفرع production في مشروع Neon my-neon-project وقاعدة neondb.
- النوع: Secret.

لا تضع قيمة DATABASE_URL في GitHub أو JavaScript المتصفح. بعد حفظ المتغير، أعد نشر الفرع الرئيسي.

## الاختبار
1. افتح https://mualimi-sudani.pages.dev/admin.html واطلب رابط الدخول.
2. افتح الرسالة الواردة واضغط الرابط خلال مدة الصلاحية.
3. يجب أن تعرض الصفحة لوحة الإدارة بعد تحقق الخادم.
4. حساب الطالب يجب أن يحصل على 403 ولا يدخل لوحة الإدارة.
5. طلب التحقق دون جلسة صالحة يجب أن يفشل.
