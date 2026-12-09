package tomasulo;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.List;

/**
 * Main memory: an array of bytes (byte addressable). Multi-byte values are
 * stored little-endian (lowest byte at the lowest address):
 *   LW/SW   4 bytes, signed integer
 *   LD/SD   8 bytes, signed integer
 *   L.D/S.D 8 bytes, IEEE-754 double
 */
public final class Memory {
    private Memory() {}

    /** Updated project clarifications: the first 80 bytes hold these 10 doubles (8 bytes each). */
    public static final double[] COURSE_MEMORY = {4, 2, 3, 6, 5, 10, 7, 8, 9, 9};
    /** Bytes needed to hold all the course doubles (10 x 8 = 80). */
    public static final int COURSE_MEMORY_BYTES = COURSE_MEMORY.length * 8;

    /** Small seeded random generator (mulberry32) so the same seed gives the same memory. */
    public static class SeededRandom {
        private int a;

        public SeededRandom(int seed) {
            a = seed;
        }

        /** A number in [0, 1). */
        public double next() {
            a = a + 0x6d2b79f5;
            int t = a;
            t = (t ^ (t >>> 15)) * (t | 1);
            t ^= t + (t ^ (t >>> 7)) * (t | 61);
            return ((t ^ (t >>> 14)) & 0xffffffffL) / 4294967296.0;
        }
    }

    /**
     * Creates the memory:
     *  - course: bytes 0..79 = the 10 doubles of COURSE_MEMORY, the rest 0
     *  - double / word: every slot gets a random value 1..10 (seeded)
     *  - zero: all 0
     * Then the explicit values from the configuration overwrite their bytes.
     */
    public static byte[] create(int size, List<SimConfig.MemInit> init, String mode, int seed) {
        byte[] mem = new byte[size];
        if (mode.equals("course")) {
            // Never build a partial course image: a smaller memory is a configuration error.
            if (size < COURSE_MEMORY_BYTES) {
                throw new SimulationError("Course memory needs at least " + COURSE_MEMORY_BYTES + " bytes (10 doubles); memory size is " + size);
            }
            for (int i = 0; i < COURSE_MEMORY.length; i++) write(mem, i * 8, "double", Value.ofFp(COURSE_MEMORY[i]));
        } else if (!mode.equals("zero")) {
            SeededRandom rand = new SeededRandom(seed);
            int step = mode.equals("double") ? 8 : 4;
            for (int addr = 0; addr + step <= size; addr += step) {
                write(mem, addr, mode, Value.ofFp(1 + Math.floor(rand.next() * 10)));
            }
        }
        for (SimConfig.MemInit m : init) write(mem, m.address(), m.kind(), Value.ofFp(m.value()));
        return mem;
    }

    public static void checkRange(byte[] mem, long address, int width) {
        if (address < 0 || address > mem.length - width) {
            throw new SimulationError("Memory access out of range: address " + Format.number(address) + " (width " + width
                    + " bytes) is outside 0.." + (mem.length - 1));
        }
    }

    private static ByteBuffer at(byte[] mem, long address, int width) {
        return ByteBuffer.wrap(mem, (int) address, width).order(ByteOrder.LITTLE_ENDIAN);
    }

    /** Loads a value: LW sign-extends 32 bits to 64, LD reads all 64 bits, L.D reads a double. */
    public static Value load(byte[] mem, long address, String kind) {
        int w = Isa.width(kind);
        checkRange(mem, address, w);
        ByteBuffer b = at(mem, address, w);
        return switch (kind) {
            case "byte" -> Value.ofFp(b.get());
            case "word" -> Value.ofInt(b.getInt());
            case "dword" -> Value.ofInt(b.getLong());
            default -> Value.ofFp(b.getDouble());
        };
    }

    /** Reads a value as a plain number (for display and tests). */
    public static double read(byte[] mem, long address, String kind) {
        return load(mem, address, kind).asDouble();
    }

    /** Writes a value. SW keeps the low 32 bits; integers are written exactly. */
    public static void write(byte[] mem, long address, String kind, Value value) {
        int w = Isa.width(kind);
        checkRange(mem, address, w);
        ByteBuffer b = at(mem, address, w);
        switch (kind) {
            case "byte" -> b.put((byte) jsToInt32(value.exact().doubleValue()));
            case "word" -> b.putInt(value.low32());
            case "dword" -> b.putLong(value.asLong());
            default -> b.putLong(Double.doubleToLongBits(value.asDouble()));
        }
    }

    /** JavaScript ToInt32 (used for byte values): integer part modulo 2^32. */
    private static int jsToInt32(double v) {
        if (Double.isNaN(v) || Double.isInfinite(v)) return 0;
        double t = v < 0 ? Math.ceil(v) : Math.floor(v);
        return (int) (long) (t % 4294967296.0);
    }

    /** True if byte ranges [a, a+aw) and [b, b+bw) share at least one byte (an address clash). */
    public static boolean rangesOverlap(long a, int aw, long b, int bw) {
        return a < b + bw && b < a + aw;
    }
}
