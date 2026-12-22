import java.security.*; import java.security.spec.*; import javax.crypto.*; import javax.crypto.spec.*; import java.util.*; import java.nio.charset.StandardCharsets;
public class ChatCryptoCheck { public static void main(String[] a) throws Exception {
  String json = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(a[0])));
  java.util.function.Function<String,String> g = k -> { int i = json.indexOf("\"" + k + "\""); int s = json.indexOf('"', json.indexOf(':', i)) + 1; return json.substring(s, json.indexOf('"', s)); };
  byte[] pk8 = Base64.getDecoder().decode(g.apply("device_pkcs8")); byte[] blob = Base64.getDecoder().decode(g.apply("blob"));
  PrivateKey priv = KeyFactory.getInstance("EC").generatePrivate(new PKCS8EncodedKeySpec(pk8));
  byte[] ep = Arrays.copyOfRange(blob, 1, 66), nonce = Arrays.copyOfRange(blob, 66, 78), ct = Arrays.copyOfRange(blob, 78, blob.length);
  ECParameterSpec spec = ((java.security.interfaces.ECPrivateKey) priv).getParams();
  ECPoint pt = new ECPoint(new java.math.BigInteger(1, Arrays.copyOfRange(ep, 1, 33)), new java.math.BigInteger(1, Arrays.copyOfRange(ep, 33, 65)));
  PublicKey pub = KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(pt, spec));
  KeyAgreement ka = KeyAgreement.getInstance("ECDH"); ka.init(priv); ka.doPhase(pub, true); byte[] shared = ka.generateSecret();
  byte[] info = "hulhup-dm-v1".getBytes(StandardCharsets.UTF_8);
  Mac h = Mac.getInstance("HmacSHA256"); h.init(new SecretKeySpec(new byte[32], "HmacSHA256")); byte[] prk = h.doFinal(shared);
  h.init(new SecretKeySpec(prk, "HmacSHA256")); h.update(info); h.update((byte) 1); byte[] okm = h.doFinal();
  Cipher c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(okm, "AES"), new GCMParameterSpec(128, nonce)); c.updateAAD(info);
  System.out.println(new String(c.doFinal(ct), StandardCharsets.UTF_8));
}}
