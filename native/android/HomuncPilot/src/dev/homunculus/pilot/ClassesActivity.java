// This week's classes: a row per class; tapping one opens its booking.
package dev.homunculus.pilot;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.widget.LinearLayout;
import android.widget.TextView;

public class ClassesActivity extends Activity {
    static final String[][] SESSIONS = {
        { "Morning flow", "Tuesday 7:00", "Ines" },
        { "Gentle stretch", "Wednesday 12:30", "Tom" },
        { "Evening restore", "Thursday 19:00", "Ines" },
    };

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        float dp = getResources().getDisplayMetrics().density;
        LinearLayout list = new LinearLayout(this);
        list.setOrientation(LinearLayout.VERTICAL);
        for (String[] s : SESSIONS) {
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.VERTICAL);
            row.setPadding((int) (16 * dp), (int) (14 * dp), (int) (16 * dp), (int) (14 * dp));
            row.setClickable(true);
            row.setFocusable(true);
            TextView name = new TextView(this);
            name.setText(s[0]);
            name.setTextSize(17);
            name.setTextColor(Color.BLACK);
            TextView when = new TextView(this);
            when.setText(s[1] + " · " + s[2]);
            when.setTextSize(15);
            row.addView(name);
            row.addView(when);
            row.setOnClickListener(v -> startActivity(new Intent(this, BookingActivity.class).putExtra("session", s[0] + ", " + s[1])));
            list.addView(row);
        }
        setContentView(list);
    }
}
