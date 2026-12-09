package tomasulo;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;

/** How numbers and addresses are shown in the GUI and in the event log. */
public final class Format {
    private Format() {}

    /**
     * Shows a value. Integers exactly ("32", "-1"); FP values with at least 2
     * decimals ("4.00", "0.50", "1.33") and up to 6 significant digits.
     */
    public static String num(Value v) {
        if (v == null) return "—";
        if (!v.fp) return Long.toString(v.i);
        double x = v.d;
        if (Double.isNaN(x)) return "NaN";
        if (Double.isInfinite(x)) return x > 0 ? "∞" : "-∞";
        double s = x == 0 ? 0.0 : new BigDecimal(x).round(new MathContext(6, RoundingMode.HALF_UP)).doubleValue();
        double cents = s * 100;
        if (Math.abs(cents - Math.round(cents)) < 1e-9 && Math.abs(s) < 1e15) {
            return new BigDecimal(s).setScale(2, RoundingMode.HALF_UP).toPlainString();
        }
        return number(s);
    }

    /** A plain number the way the original (JavaScript) version prints it: 8, 2.5, 1e+21. */
    public static String number(double x) {
        if (Double.isNaN(x)) return "NaN";
        if (Double.isInfinite(x)) return x > 0 ? "Infinity" : "-Infinity";
        if (x == 0) return "0";
        double a = Math.abs(x);
        BigDecimal shortest = new BigDecimal(Double.toString(x)).stripTrailingZeros();
        if (a >= 1e-7 && a < 1e21) return shortest.toPlainString();
        // exponent form: 1.5e+21, 1e-7
        String digits = shortest.unscaledValue().abs().toString();
        int exp = digits.length() - 1 - shortest.scale();
        String mant = digits.length() == 1 ? digits : digits.charAt(0) + "." + digits.substring(1);
        return (x < 0 ? "-" : "") + mant + "e" + (exp >= 0 ? "+" : "-") + Math.abs(exp);
    }

    /** An integer that the JavaScript version holds as a double (exact up to 2^53). */
    public static String number(long v) {
        if (Math.abs(v) <= (1L << 53)) return Long.toString(v);
        return number((double) v);
    }

    /** Address in hex, at least 4 digits: 0x0040. */
    public static String hex(long addr) {
        String s = Long.toString(addr, 16).toUpperCase();
        while (s.length() < 4) s = "0" + s;
        return "0x" + s;
    }

    public static String hex(Integer addr) {
        return addr == null ? "—" : hex((long) addr);
    }

    /** Two-bit predictor state as text: 3 -> "11". */
    public static String bits(int counter) {
        String s = Integer.toBinaryString(counter);
        return s.length() < 2 ? "0" + s : s;
    }

    public static String plural(int n, String word) {
        return n + " " + word + (n > 1 ? "s" : "");
    }
}
