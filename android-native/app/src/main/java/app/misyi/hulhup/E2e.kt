package app.misyi.hulhup

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.security.spec.PKCS8EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** Kripto Pesan (docs/chat-e2e.md §1): P-256 ECDH + HKDF + AES-GCM, pembungkus kunci PBKDF2 manual (minSdk 24). */
object E2e {
    const val MIN_PASS = 8
    const val ITER = 310000
    private val INFO = "hulhup-dm-v1".toByteArray(Charsets.UTF_8)
    private val AAD_KEY = "hulhup-key-v1".toByteArray(Charsets.UTF_8)
    private val AAD_MEDIA = "hulhup-dm-media-v1".toByteArray(Charsets.UTF_8)
    private val rnd = SecureRandom()

    fun b64(b: ByteArray): String = Base64.encodeToString(b, Base64.NO_WRAP)
    fun unb64(s: String): ByteArray = Base64.decode(s, Base64.DEFAULT)
    fun random(n: Int): ByteArray { val b = ByteArray(n); rnd.nextBytes(b); return b }
    /** Id unik per pesan (8–40 karakter: huruf, angka, _ dan -). */
    fun newCid(): String = b64(random(16)).replace('+', '-').replace('/', '_').replace("=", "")

    private fun gcm(enc: Boolean, key: ByteArray, iv: ByteArray, aad: ByteArray, data: ByteArray): ByteArray {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(if (enc) Cipher.ENCRYPT_MODE else Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        c.updateAAD(aad)
        return c.doFinal(data)
    }

    // ── pembungkus kunci dengan kata sandi chat ──
    fun pbkdf2(pass: String, salt: ByteArray, iter: Int): ByteArray {
        val h = Mac.getInstance("HmacSHA256")
        h.init(SecretKeySpec(java.text.Normalizer.normalize(pass, java.text.Normalizer.Form.NFKC).toByteArray(Charsets.UTF_8), "HmacSHA256"))
        val s1 = salt.copyOf(salt.size + 4); s1[salt.size + 3] = 1
        var u = h.doFinal(s1)
        val t = u.clone()
        for (i in 1 until iter) {
            u = h.doFinal(u)
            for (j in 0 until 32) t[j] = (t[j].toInt() xor u[j].toInt()).toByte()
        }
        return t
    }

    fun wrap(pkcs8: ByteArray, pass: String): String {
        val salt = random(16); val iv = random(12)
        val k = pbkdf2(pass, salt, ITER)
        val ct = gcm(true, k, iv, AAD_KEY, pkcs8)
        return JSONObject().put("v", 1).put("salt", b64(salt)).put("iter", ITER).put("iv", b64(iv)).put("ct", b64(ct)).toString()
    }

    /** PKCS8 kunci pribadi, atau null bila kata sandi salah / pembungkus rusak. */
    fun unwrap(wrapped: String, pass: String): ByteArray? = try {
        val w = JSONObject(wrapped)
        val iter = w.getInt("iter")
        if (iter < 1 || iter > 5_000_000 || pass.isEmpty()) null
        else gcm(false, pbkdf2(pass, unb64(w.getString("salt")), iter), unb64(w.getString("iv")), AAD_KEY, unb64(w.getString("ct")))
    } catch (_: Exception) { null }

    // ── kunci akun ──
    class Acc(val pub: ByteArray, val pkcs8: ByteArray)

    private fun fix32(v: BigInteger, o: ByteArray, off: Int) {
        val b = v.toByteArray()
        val n = if (b.size > 32) 32 else b.size
        System.arraycopy(b, b.size - n, o, off + 32 - n, n)
    }
    fun rawPub(p: ECPublicKey): ByteArray {
        val o = ByteArray(65); o[0] = 4
        fix32(p.w.affineX, o, 1); fix32(p.w.affineY, o, 33)
        return o
    }
    private fun newPair(): java.security.KeyPair {
        val g = KeyPairGenerator.getInstance("EC")
        g.initialize(ECGenParameterSpec("secp256r1"))
        return g.generateKeyPair()
    }
    fun genAccount(): Acc {
        val kp = newPair()
        return Acc(rawPub(kp.public as ECPublicKey), kp.private.encoded)
    }
    fun privOf(pkcs8: ByteArray): PrivateKey = KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(pkcs8))

    private fun pubFromRaw(raw: ByteArray, spec: ECParameterSpec): PublicKey {
        if (raw.size != 65 || raw[0].toInt() != 4) throw IllegalArgumentException("pub")
        val pt = ECPoint(BigInteger(1, raw.copyOfRange(1, 33)), BigInteger(1, raw.copyOfRange(33, 65)))
        return KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(pt, spec))
    }
    private fun derive(priv: PrivateKey, pub: PublicKey): ByteArray {
        val ka = KeyAgreement.getInstance("ECDH")
        ka.init(priv); ka.doPhase(pub, true)
        val shared = ka.generateSecret()
        val h = Mac.getInstance("HmacSHA256")
        h.init(SecretKeySpec(ByteArray(32), "HmacSHA256"))
        val prk = h.doFinal(shared)
        h.init(SecretKeySpec(prk, "HmacSHA256"))
        h.update(INFO); h.update(1.toByte())
        return h.doFinal()
    }

    /** Envelope: 0x01 || E.public(65) || nonce(12) || ct, base64. */
    fun seal(plain: String, recipient: ByteArray): String {
        val e = newPair()
        val epub = e.public as ECPublicKey
        val key = derive(e.private, pubFromRaw(recipient, epub.params))
        val nonce = random(12)
        val ct = gcm(true, key, nonce, INFO, plain.toByteArray(Charsets.UTF_8))
        val out = ByteArray(1 + 65 + 12 + ct.size)
        out[0] = 1
        System.arraycopy(rawPub(epub), 0, out, 1, 65)
        System.arraycopy(nonce, 0, out, 66, 12)
        System.arraycopy(ct, 0, out, 78, ct.size)
        return b64(out)
    }
    fun open(blob: String, priv: PrivateKey): String {
        val u = unb64(blob)
        if (u.size < 95 || u[0].toInt() != 1) throw IllegalArgumentException("versi")
        val key = derive(priv, pubFromRaw(u.copyOfRange(1, 66), (priv as ECPrivateKey).params))
        val pt = gcm(false, key, u.copyOfRange(66, 78), INFO, u.copyOfRange(78, u.size))
        return String(pt, Charsets.UTF_8)
    }

    // ── media: nonce(12) || AES-GCM ──
    class Enc(val key: String, val data: ByteArray)
    fun encryptMedia(bytes: ByteArray): Enc {
        val k = random(32); val nonce = random(12)
        val ct = gcm(true, k, nonce, AAD_MEDIA, bytes)
        return Enc(b64(k), nonce + ct)
    }
    fun decryptMedia(data: ByteArray, key: String): ByteArray =
        gcm(false, unb64(key), data.copyOfRange(0, 12), AAD_MEDIA, data.copyOfRange(12, data.size))

    // ── kode keamanan ──
    private fun cmp(a: ByteArray, b: ByteArray): Int {
        for (i in 0 until minOf(a.size, b.size)) { val d = (a[i].toInt() and 255) - (b[i].toInt() and 255); if (d != 0) return d }
        return a.size - b.size
    }
    fun safety(pubA: String, pubB: String): String {
        val x = unb64(pubA); val y = unb64(pubB)
        val all = if (cmp(x, y) <= 0) x + y else y + x
        val d = MessageDigest.getInstance("SHA-256").digest(all)
        val hex = d.joinToString("") { "%02x".format(it) }.take(30)
        return hex.chunked(5).joinToString(" ")
    }

    // ── penyimpanan kunci lokal: PKCS8 dibungkus AES-GCM milik AndroidKeyStore ──
    private const val ALIAS = "hulhup_chat_wrap"
    private fun sp(): SharedPreferences = Store.app.getSharedPreferences("hulhup_e2e", Context.MODE_PRIVATE)
    private fun wrapKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore"); ks.load(null)
        val have = ks.getKey(ALIAS, null)
        if (have is SecretKey) return have
        val g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        g.init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setRandomizedEncryptionRequired(true).build())
        return g.generateKey()
    }

    class Local(val pub: String, val ver: Int, val pkcs8: ByteArray)

    fun saveLocal(user: String, pub: String, ver: Int, pkcs8: ByteArray) {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, wrapKey())
        val ct = c.doFinal(pkcs8)
        val o = JSONObject().put("u", user).put("pub", pub).put("ver", ver).put("iv", b64(c.iv)).put("ct", b64(ct))
        sp().edit().putString("acc", o.toString()).apply()
    }
    fun loadLocal(user: String): Local? {
        return try {
            val s = sp().getString("acc", null) ?: return null
            val o = JSONObject(s)
            if (o.optString("u") != user) return null
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.DECRYPT_MODE, wrapKey(), GCMParameterSpec(128, unb64(o.getString("iv"))))
            Local(o.getString("pub"), o.optInt("ver", 1), c.doFinal(unb64(o.getString("ct"))))
        } catch (_: Exception) { null }
    }
    /** Logout / sesi habis: hapus kunci lokal beserta kunci Keystore-nya. */
    fun wipeLocal() {
        try { sp().edit().clear().apply() } catch (_: Exception) {}
        try { val ks = KeyStore.getInstance("AndroidKeyStore"); ks.load(null); if (ks.containsAlias(ALIAS)) ks.deleteEntry(ALIAS) } catch (_: Exception) {}
    }
}
