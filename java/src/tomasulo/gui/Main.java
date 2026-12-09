package tomasulo.gui;

import java.awt.BorderLayout;

import javax.swing.JFrame;
import javax.swing.JOptionPane;
import javax.swing.JTabbedPane;
import javax.swing.SwingUtilities;
import javax.swing.UIManager;

import tomasulo.Examples;
import tomasulo.Parser;
import tomasulo.SimConfig;
import tomasulo.Simulator;

/**
 * The main window. It holds the shared state (program, configuration, mode
 * and the running simulation) and one tab per page.
 *
 * Going back one cycle simply runs the program again from the start to the
 * previous cycle: the simulation is deterministic, so this gives exactly the
 * same state without having to save a copy of every cycle.
 */
public class Main extends JFrame {
    String source;
    String programName;
    SimConfig config;
    /** "tomasulo" or "pipeline" */
    String mode = "tomasulo";
    /** The running simulation, or null before Start. */
    Simulator sim;

    final JTabbedPane tabs = new JTabbedPane();
    final ProgramPanel programPanel;
    final ConfigPanel configPanel;
    final SimulationPanel simulationPanel;
    final MemoryPanel memoryPanel;
    final StatsPanel statsPanel;

    public Main() {
        super("Tomasulo Simulator · CSEN 702");
        Examples.Example official = Examples.byId("official");
        source = official.code;
        programName = official.title;
        config = official.config();

        programPanel = new ProgramPanel(this);
        configPanel = new ConfigPanel(this);
        simulationPanel = new SimulationPanel(this);
        memoryPanel = new MemoryPanel(this);
        statsPanel = new StatsPanel(this);
        tabs.addTab("Simulation", simulationPanel);
        tabs.addTab("Program", programPanel);
        tabs.addTab("Configuration", configPanel);
        tabs.addTab("Cache & memory", memoryPanel);
        tabs.addTab("Performance", statsPanel);
        tabs.addChangeListener(e -> refreshAll());
        add(tabs, BorderLayout.CENTER);

        setDefaultCloseOperation(EXIT_ON_CLOSE);
        setSize(1400, 880);
        setLocationRelativeTo(null);
        refreshAll();
    }

    /** Discards the simulation (after the program, the configuration or the mode changed). */
    void resetSimulation() {
        simulationPanel.stopTimer();
        sim = null;
        refreshAll();
    }

    /** Parses and checks everything, then creates the simulation at cycle 0. Returns false on errors. */
    boolean start() {
        Parser.Result parsed = Parser.parse(source);
        if (!parsed.ok()) {
            JOptionPane.showMessageDialog(this, "The program has errors:\n" + parsed.errorText(), "Program errors", JOptionPane.ERROR_MESSAGE);
            tabs.setSelectedComponent(programPanel);
            return false;
        }
        var issues = config.validate();
        if (!issues.isEmpty()) {
            JOptionPane.showMessageDialog(this, "Invalid configuration: " + issues.get(0).message(), "Configuration", JOptionPane.ERROR_MESSAGE);
            tabs.setSelectedComponent(configPanel);
            return false;
        }
        sim = Simulator.create(mode, parsed.program(), config.copy());
        return true;
    }

    /** Shows the state at the end of cycle `target` (runs the program again from cycle 0 if going back). */
    void goToCycle(int target) {
        if (sim == null && !start()) return;
        if (target < sim.cycle) {
            sim = Simulator.create(mode, sim.program, sim.config);
        }
        while (sim.cycle < target && !sim.done) sim.step();
        refreshAll();
    }

    void refreshAll() {
        simulationPanel.refresh();
        memoryPanel.refresh();
        statsPanel.refresh();
        configPanel.refreshLock();
        programPanel.refreshLock();
    }

    public static void main(String[] args) {
        try {
            UIManager.setLookAndFeel(UIManager.getSystemLookAndFeelClassName());
        } catch (Exception ignored) {
            // the default look is fine too
        }
        SwingUtilities.invokeLater(() -> new Main().setVisible(true));
    }
}
