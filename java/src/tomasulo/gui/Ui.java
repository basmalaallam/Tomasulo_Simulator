package tomasulo.gui;

import java.awt.BorderLayout;
import java.awt.Color;
import java.awt.Component;
import java.awt.Dimension;
import java.awt.Font;
import java.util.List;

import javax.swing.BorderFactory;
import javax.swing.JComponent;
import javax.swing.JLabel;
import javax.swing.JPanel;
import javax.swing.JScrollPane;
import javax.swing.JTable;
import javax.swing.table.DefaultTableCellRenderer;
import javax.swing.table.DefaultTableModel;

/** Small helpers shared by the GUI panels (tables, titled sections, colours). */
final class Ui {
    private Ui() {}

    static final Font MONO = new Font(Font.MONOSPACED, Font.PLAIN, 13);
    static final Font BOLD = new Font(Font.SANS_SERIF, Font.BOLD, 13);

    static final Color GREEN = new Color(0xD8F5DF);
    static final Color BLUE = new Color(0xDCE9FF);
    static final Color YELLOW = new Color(0xFFF3C4);
    static final Color ORANGE = new Color(0xFFE0C2);
    static final Color RED = new Color(0xFFD6D6);
    static final Color GREY = new Color(0xEEEEEE);
    static final Color PURPLE = new Color(0xEADCFF);

    /** A read-only table with the given column names. */
    static JTable table(String... columns) {
        DefaultTableModel model = new DefaultTableModel(columns, 0) {
            @Override
            public boolean isCellEditable(int row, int column) {
                return false;
            }
        };
        JTable t = new JTable(model);
        t.setFont(MONO);
        t.setRowHeight(22);
        t.getTableHeader().setFont(BOLD);
        t.setFillsViewportHeight(true);
        return t;
    }

    /** Replaces all rows of a table. */
    static void setRows(JTable t, List<Object[]> rows) {
        DefaultTableModel m = (DefaultTableModel) t.getModel();
        m.setRowCount(0);
        for (Object[] r : rows) m.addRow(r);
    }

    /** A component with a title above it, inside a scroll pane when it is a table. */
    static JPanel section(String title, JComponent content) {
        JPanel p = new JPanel(new BorderLayout());
        JLabel l = new JLabel(title);
        l.setFont(BOLD);
        l.setBorder(BorderFactory.createEmptyBorder(4, 4, 4, 4));
        p.add(l, BorderLayout.NORTH);
        p.add(content instanceof JTable ? new JScrollPane(content) : content, BorderLayout.CENTER);
        return p;
    }

    static void widths(JTable t, int... w) {
        for (int i = 0; i < w.length && i < t.getColumnCount(); i++) t.getColumnModel().getColumn(i).setPreferredWidth(w[i]);
    }

    static Dimension size(int w, int h) {
        return new Dimension(w, h);
    }

    /** Colours rows by the text in one column (e.g. a status column). */
    static void colorRowsBy(JTable t, int column, java.util.function.Function<String, Color> colorOf) {
        t.setDefaultRenderer(Object.class, new DefaultTableCellRenderer() {
            @Override
            public Component getTableCellRendererComponent(JTable table, Object value, boolean sel, boolean focus, int row, int col) {
                Component c = super.getTableCellRendererComponent(table, value, sel, focus, row, col);
                if (!sel && column >= table.getModel().getColumnCount()) c.setBackground(Color.WHITE);
                else if (!sel) {
                    Object key = table.getModel().getValueAt(table.convertRowIndexToModel(row), column);
                    Color bg = colorOf.apply(key == null ? "" : key.toString());
                    c.setBackground(bg == null ? Color.WHITE : bg);
                }
                return c;
            }
        });
    }
}
