package tomasulo;

/**
 * 32 integer (R) and 32 FP (F) registers. R0 is always 0.
 * qi = tag of the reservation station that will produce the register (Tomasulo), or null.
 */
public class RegisterFile {
    public static class Entry {
        public Value value;
        public String qi;

        Entry(Value value) {
            this.value = value;
        }
    }

    public final Entry[] R = new Entry[32];
    public final Entry[] F = new Entry[32];

    public RegisterFile(SimConfig config) {
        for (int i = 0; i < 32; i++) {
            double r = i == 0 ? 0 : config.initialR.getOrDefault(i, 0.0);
            R[i] = new Entry(Value.ofInt(Value.truncToLong(r)));
            F[i] = new Entry(Value.ofFp(config.initialF.getOrDefault(i, 0.0)));
        }
    }

    private RegisterFile() {}

    public Entry get(Program.Reg r) {
        return r.kind() == 'R' ? R[r.index()] : F[r.index()];
    }

    public Entry[] file(char kind) {
        return kind == 'R' ? R : F;
    }

    /** A copy (used to save the register status when a branch issues). */
    public RegisterFile copy() {
        RegisterFile c = new RegisterFile();
        for (int i = 0; i < 32; i++) {
            c.R[i] = new Entry(R[i].value);
            c.R[i].qi = R[i].qi;
            c.F[i] = new Entry(F[i].value);
            c.F[i].qi = F[i].qi;
        }
        return c;
    }
}
