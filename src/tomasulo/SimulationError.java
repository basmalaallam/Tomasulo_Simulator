package tomasulo;

/** A runtime error of the simulated program (e.g. a memory access out of range). */
public class SimulationError extends RuntimeException {
    public SimulationError(String message) {
        super(message);
    }
}
