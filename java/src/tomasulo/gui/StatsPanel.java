package tomasulo.gui;

import java.awt.BorderLayout;
import java.awt.GridLayout;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import javax.swing.JOptionPane;
import javax.swing.JPanel;
import javax.swing.JTable;

import tomasulo.Parser;
import tomasulo.Simulator;

/** Performance page: statistics of the current run, and Tomasulo vs. the regular pipeline. */
class StatsPanel extends JPanel {
    private final Main app;
    private final JTable current = Ui.table("Metric", "Value");
    private final JTable compare = Ui.table("Metric", "Tomasulo", "Regular pipeline");
    private final Ui.Card currentCard = new Ui.Card("Current simulation", "");

    StatsPanel(Main app) {
        super(new BorderLayout());
        this.app = app;
        setOpaque(false);
        for (JTable t : new JTable[] {current, compare}) {
            Ui.mono(t, 1, 2);
            Ui.cellStyle(t, (cell, table, row, col, text) -> {
                if (col == 0) cell.setForeground(text.startsWith("   ") ? Ui.TEXT3 : Ui.TEXT2);
                if (col == 1 && table == compare) cell.setForeground(Ui.ACCENT);
                if (col == 2) cell.setForeground(new java.awt.Color(0xd0679f));
            });
        }
        currentCard.body(Ui.flush(current), false);
        Ui.Btn run = new Ui.Btn("Compare on this program", true);
        run.addActionListener(e -> compare());
        Ui.Card compareCard = Ui.card("Tomasulo vs. regular pipeline", "both run to the end with the current configuration", Ui.flush(compare), false);
        compareCard.actions.add(run);

        JPanel grid = new JPanel(new GridLayout(1, 2, 14, 0));
        grid.setOpaque(false);
        JPanel l = new JPanel(new BorderLayout());
        l.setOpaque(false);
        l.add(currentCard, BorderLayout.NORTH);
        JPanel r = new JPanel(new BorderLayout());
        r.setOpaque(false);
        r.add(compareCard, BorderLayout.NORTH);
        grid.add(l);
        grid.add(r);
        add(Ui.page("Performance", "Cycles, CPI, stalls, cache and branch statistics, and a comparison of the two execution modes.", grid), BorderLayout.CENTER);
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
        else rows.add(new Object[] {"No simulation loaded", "press Start in the workspace"});
        Ui.setRows(current, rows);
        currentCard.sub.setText(app.sim == null ? "" : (app.mode.equals("tomasulo") ? "Tomasulo" : "regular pipeline") + " · up to cycle " + app.sim.cycle);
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
