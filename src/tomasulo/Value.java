package tomasulo;

import java.math.BigDecimal;
import java.math.BigInteger;

/**
 * A register or result value.
 *  - Integer (R) registers hold exact 64-bit two's-complement integers (Java long).
 *  - FP (F) registers hold IEEE-754 doubles.
 * A value remembers which of the two it is, so it can be shown correctly
 * (integers as "32", FP values as "4.00").
 */
public final class Value {
    public final boolean fp;
    public final long i;
    public final double d;

    private Value(boolean fp, long i, double d) {
        this.fp = fp;
        this.i = i;
        this.d = d;
    }

    public static Value ofInt(long v) {
        return new Value(false, v, 0);
    }

    public static Value ofFp(double v) {
        return new Value(true, 0, v);
    }

    /** The value as a 64-bit integer (an FP value is truncated toward zero, then wrapped to 64 bits). */
    public long asLong() {
        return fp ? truncToLong(d) : i;
    }

    /** The value as a double. */
    public double asDouble() {
        return fp ? d : (double) i;
    }

    /** Low 64 bits of the integer part of d (like BigInt.asIntN(64, BigInt(Math.trunc(d)))). */
    public static long truncToLong(double d) {
        if (Double.isNaN(d) || Double.isInfinite(d)) return 0;
        double t = d < 0 ? Math.ceil(d) : Math.floor(d);
        if (Math.abs(t) < 9.2e18) return (long) t;
        return new BigDecimal(t).toBigInteger().longValue(); // keeps the low 64 bits
    }

    /** Low 32 bits of the integer part of the value (used by SW and 'word' memory values). */
    public int low32() {
        if (!fp) return (int) i;
        if (Double.isNaN(d) || Double.isInfinite(d)) return 0;
        double t = d < 0 ? Math.ceil(d) : Math.floor(d);
        if (Math.abs(t) < 9.2e18) return (int) (long) t;
        return new BigDecimal(t).toBigInteger().intValue();
    }

    /** Exact integer part (used only for checks of very large numbers). */
    public BigInteger exact() {
        return fp ? new BigDecimal(d < 0 ? Math.ceil(d) : Math.floor(d)).toBigInteger() : BigInteger.valueOf(i);
    }

    @Override
    public String toString() {
        return Format.num(this);
    }
}
