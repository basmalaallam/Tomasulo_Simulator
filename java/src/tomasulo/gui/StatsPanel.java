package tomasulo.gui;

import java.awt.BorderLayout;
import java.awt.FlowLayout;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import javax.swing.JButton;
import javax.swing.JOptionPane;
import javax.swing.JPanel;
import javax.swing.JSplitPane;
import javax.swing.JTable;

import tomasulo.Parser;
import tomasulo.Simulator;

/** Performance page: statistics of the current run, and Tomasulo vs. the regular pipeline. */
class StatsPanel extends JPanel {
    private final Main app;
    private final JTable current = Ui.table("Metric", "Value");
    private final JTable compare = Ui.table("Metric", "Tomasulo", "Regular pipeline");

    StatsPanel(Main app) {
        super(new BorderLayout());
        this.app = app;
        JButton run = new JButton("Compare Tomasulo and the regular pipeline on this program");
        run.addActionListener(e -> compare());
        JPanel bar = new JPanel(new FlowLayout(FlowLayout.LEFT));
        bar.add(run);
        JPanel right = Ui.section("Comparison (both modes run to the end with the current configuration)", compare);
        right.add(bar, BorderLayout.NORTH);
        JSplitPane split = new JSplitPane(JSplitPane.HORIZONTAL_SPLIT, Ui.section("Current simulation (up to the shown cycle)", current), right);
        split.setResizeWeight(0.45);
        add(split, BorderLayout.CENTER);
    }

    private static List<String[]> metrics(Simulator.Stats s) {
        List<String[]> m = new ArrayList<>();
        m.add(new String[] {"Cycles", "" + s.cycles});
        m.add(new String[] {"Instructions completed", "" + s.completed});
        m.add(new String[] {"Instructions issued / fetched", "" + s.issued});
        m.add(new String[] {"Instructions flushed", "" + s.flushed});
        m.add(new String[] {"CPI", String.format("%.3f", s.cpi)});
        m.add(new String[] {"IPC", String.format("%.3f", s.ipc)});
        m.add(new String[] {"Stall cycles", "" + s.stallCycles});
        for (Map.Entry<String, Integer> e : s.stallBreakdown.entrySet()) m.add(new String[] {"   " + e.getKey(), "" + e.getValue()});
        m.add(new String[] {"Cache accesses", "" + s.cacheAccesses});
        m.add(new String[] {"Cache hits / misses", s.cacheHits + " / " + s.cacheMisses});
        m.add(new String[] {"Cache hit rate", String.format("%.1f %%", 100 * s.cacheHitRate)});
        m.add(new String[] {"Branches resolved", "" + s.branches});
        m.add(new String[] {"Mispredictions", "" + s.mispredictions});
        m.add(new String[] {"Prediction accuracy", String.format("%.1f %%", 100 * s.predictionAccuracy)});
        m.add(new String[] {"Forwarded operands (pipeline)", "" + s.forwards});
        m.add(new String[] {"CDB conflicts (Tomasulo)", "" + s.cdbConflicts});
        for (Map.Entry<String, Double> e : s.utilization.entrySet()) m.add(new String[] {"Utilization " + e.getKey(), String.format("%.1f %%", 100 * e.getValue())});
        return m;
    }

    void refresh() {
        List<Object[]> rows = new ArrayList<>();
        if (app.sim != null) for (String[] r : metrics(app.sim.stats())) rows.add(r);
        else rows.add(new Object[] {"No simulation loaded", "press Start on the Simulation page"});
        Ui.setRows(current, rows);
    }

    private void compare() {
        Parser.Result parsed = Parser.parse(app.source);
        if (!parsed.ok() || !app.config.validate().isEmpty()) {
            JOptionPane.showMessageDialog(this, "Fix the program and the configuration first.");
            return;
        }
        Simulator.Stats t = Simulator.create("tomasulo", parsed.program(), app.config.copy()).runToEnd().stats();
        Simulator.Stats p = Simulator.create("pipeline", parsed.program(), app.config.copy()).runToEnd().stats();
        List<String[]> a = metrics(t);
        List<String[]> b = metrics(p);
        List<Object[]> rows = new ArrayList<>();
        // the two modes have different stall and unit names: show each list, aligned where the names match
        for (String[] x : a) {
            String other = "";
            for (String[] y : b) if (y[0].equals(x[0])) other = y[1];
            rows.add(new Object[] {x[0], x[1], other});
        }
        for (String[] y : b) {
            boolean shown = false;
            for (String[] x : a) if (x[0].equals(y[0])) shown = true;
            if (!shown) rows.add(new Object[] {y[0], "", y[1]});
        }
        Ui.setRows(compare, rows);
    }
}
