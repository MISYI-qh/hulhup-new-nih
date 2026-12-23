# Hanya pengacakan nama (tanpa buang/ubah kode) supaya aman dan sulit dibaca; pustaka membawa aturan consumer masing-masing.
-dontshrink
-dontoptimize
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,RuntimeVisibleAnnotations
# JNI: kelas yang dipanggil balik dari kode native tidak boleh diganti namanya.
-keep class com.arthenica.** { *; }
-keepclasseswithmembernames class * { native <methods>; }
# Komponen yang dirujuk Manifest lewat nama.
-keep class app.misyi.hulhup.MainActivity { *; }
-keep class app.misyi.hulhup.ReminderReceiver { *; }
-keep class app.misyi.hulhup.InstallResult { *; }
-keep class app.misyi.hulhup.BootReceiver { *; }
-keep class app.misyi.hulhup.PushService { *; }
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-dontwarn javax.annotation.**
# WebRTC: dipanggil balik dari kode native (JNI).
-keep class org.webrtc.** { *; }
-dontwarn org.webrtc.**
-keep class app.misyi.hulhup.CallService { *; }
-keep class app.misyi.hulhup.CallActionReceiver { *; }
-dontwarn com.arthenica.**
-dontwarn org.webrtc.**
# Hanya pengacakan nama: kelas opsional yang tak ada di pustaka tidak boleh menggagalkan build.
-ignorewarnings
