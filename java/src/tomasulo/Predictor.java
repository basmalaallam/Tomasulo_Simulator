package tomasulo;

/**
 * 2-bit branch predictor, exactly as drawn in Lectures 1-3 (slide 78).
 *
 * The clarifications say the evaluation code has a single branch, so there is
 * ONE counter (no Pattern History Table).
 *
 *   11 (3) Strongly Taken     10 (2) Weakly Taken
 *   01 (1) Weakly Not Taken   00 (0) Strongly Not Taken
 *
 *   prediction = TAKEN in states 11 and 10, NOT TAKEN in 01 and 00
 *
 *   state | taken | not taken
 *   ------+-------+----------
 *    11   |  11   |   10
 *    10   |  11   |   00
 *    01   |  11   |   00
 *    00   |  01   |   00
 *
 * The counter starts at 11 (Strongly Taken), as required.
 */
public class Predictor {
    public static final String[] STATE_NAMES = {"Strongly Not Taken", "Weakly Not Taken", "Weakly Taken", "Strongly Taken"};

    /** Next state for each state: NEXT[state][taken ? 1 : 0]. */
    private static final int[][] NEXT = {
        {0, 1}, // 00: not taken -> 00, taken -> 01
        {0, 3}, // 01: not taken -> 00, taken -> 11
        {0, 3}, // 10: not taken -> 00, taken -> 11
        {2, 3}, // 11: not taken -> 10, taken -> 11
    };

    public final int initial;
    public int counter;
    public int predictions;
    public int mispredictions;
    public Boolean lastOutcome;
    /** Last transition: from, to and the cycle (null before the first branch). */
    public int[] lastTransition;

    public Predictor(int initial) {
        this.initial = initial;
        this.counter = initial;
    }

    public boolean predict() {
        return counter >= 2;
    }

    /** Moves to the next state of the diagram; returns {from, to}. */
    public int[] update(boolean taken, boolean mispredicted, int cycle) {
        int from = counter;
        int to = NEXT[from][taken ? 1 : 0];
        counter = to;
        predictions++;
        if (mispredicted) mispredictions++;
        lastOutcome = taken;
        lastTransition = new int[] {from, to, cycle};
        return new int[] {from, to};
    }
}
