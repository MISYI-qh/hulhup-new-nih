import javax.crypto.*; import javax.crypto.spec.*; import java.util.*; import java.nio.charset.StandardCharsets;
/** Bukti: PBKDF2 manual (HmacSHA256, jalan di API 24) + AES-GCM membuka pembungkus kunci buatan WebCrypto. */
public class ChatWrapCheck { 
  static String g(String j, String k) { int i = j.indexOf("\"" + k + "\""); int s = j.indexOf('"', j.indexOf(':', i)) + 1; int e = s; while (j.charAt(e) != '"' || j.charAt(e - 1) == '\\') e++; return j.substring(s, e).replace("\\\"", "\""); }
  public static void main(String[] a) throws Exception {
    String json = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(a[0])), StandardCharsets.UTF_8);
    String wr = json.substring(json.indexOf("\"wrap\""));
    String pass = g(wr, "passphrase"); String w = g(wr, "wrapped"); String wantPk = g(wr, "pkcs8");
    Base64.Decoder d = Base64.getDecoder();
    byte[] salt = d.decode(g(w, "salt")), iv = d.decode(g(w, "iv")), ct = d.decode(g(w, "ct")); int iter = Integer.parseInt(w.substring(w.indexOf("\"iter\":") + 7).split("[,}]")[0].trim());
    Mac h = Mac.getInstance("HmacSHA256"); h.init(new SecretKeySpec(java.text.Normalizer.normalize(pass, java.text.Normalizer.Form.NFKC).getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
    byte[] s1 = Arrays.copyOf(salt, salt.length + 4); s1[salt.length + 3] = 1; byte[] u = h.doFinal(s1), t = u.clone();
    for (int i = 1; i < iter; i++) { u = h.doFinal(u); for (int j = 0; j < 32; j++) t[j] ^= u[j]; }
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(t, "AES"), new GCMParameterSpec(128, iv)); c.updateAAD("hulhup-key-v1".getBytes(StandardCharsets.UTF_8));
    String got = Base64.getEncoder().encodeToString(c.doFinal(ct));
    System.out.println(got.equals(wantPk) ? "WRAP OK" : "WRAP BEDA");
  } }
