package tomasulo.gui;

import java.awt.BorderLayout;
import java.awt.event.MouseAdapter;
import java.awt.event.MouseEvent;
import java.util.ArrayList;
import java.util.List;

import javax.swing.JPanel;
import javax.swing.JTable;

import tomasulo.Examples;

/** Test programs page: the 20 built-in examples; loading one also loads its registers, memory and settings. */
class ProgramsPanel extends JPanel {
    ProgramsPanel(Main app) {
        super(new BorderLayout());
        setOpaque(false);
        JTable examples = Ui.table("Example", "Category", "What it shows");
        List<Object[]> rows = new ArrayList<>();
        for (Examples.Example ex : Examples.ALL) rows.add(new Object[] {ex.title, ex.category, ex.focus});
        Ui.setRows(examples, rows);
        examples.setRowHeight(34);
        examples.setAutoResizeMode(JTable.AUTO_RESIZE_LAST_COLUMN);
        Ui.widths(examples, 260, 110, 700);
        Ui.cellStyle(examples, (cell, t, row, col, text) -> {
            if (col == 0) cell.setFont(Ui.BOLD);
            if (col == 1) cell.setForeground(Ui.ACCENT);
            if (col == 2) cell.setForeground(Ui.TEXT2);
        });
        examples.setToolTipText("Double-click to load");
        examples.addMouseListener(new MouseAdapter() {
            @Override
            public void mouseClicked(MouseEvent e) {
                int r = examples.getSelectedRow();
                if (e.getClickCount() == 2 && r >= 0) app.programPanel.loadExample(Examples.ALL.get(r));
            }
        });
        Ui.Btn load = new Ui.Btn("Load selected", true);
        load.addActionListener(e -> {
            int r = examples.getSelectedRow();
            if (r >= 0) app.programPanel.loadExample(Examples.ALL.get(r));
        });
        Ui.Card card = Ui.card("Test programs", Examples.ALL.size() + " programs · double-click one to load it", Ui.flush(examples), false);
        card.actions.add(load);
        add(Ui.page("Test programs", "Each program shows one part of the processor. Loading one also loads its registers, memory and settings.", card), BorderLayout.CENTER);
    }
}
