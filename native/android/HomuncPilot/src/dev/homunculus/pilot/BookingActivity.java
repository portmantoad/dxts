// The booking form, with the pilot's two planted faults, as on the web and iOS versions: A, the Reserve button is 11 sp
// light grey (about 1.85:1) below a long policy; B, the form clears every field when the mobile number has spaces, as
// its own hint shows it.
package dev.homunculus.pilot;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

public class BookingActivity extends Activity {
    static final String POLICY = "Cancellation policy. You can cancel up to 12 hours before a class for a full credit. "
        + "Later cancellations, and missed classes, use the credit. Arrive ten minutes early so the class can start on "
        + "time; latecomers may be asked to wait for the next one. Bring water and a towel; mats are provided. If you have "
        + "an injury, tell the teacher before the class begins. We may photograph classes for our website; tell the front "
        + "desk if you'd rather not appear.";

    EditText name, email, mobile;
    TextView error, booked;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        float dp = getResources().getDisplayMetrics().density;
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (16 * dp);
        form.setPadding(pad, pad, pad, pad);
        TextView title = new TextView(this);
        title.setText(getIntent().getStringExtra("session"));
        title.setTextSize(22);
        title.setTextColor(Color.BLACK);
        form.addView(title);
        name = field(R.id.name, "Your name", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PERSON_NAME);
        email = field(R.id.email, "Email", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        mobile = field(R.id.mobile, "Mobile, e.g. 07700 900123", InputType.TYPE_CLASS_PHONE);
        form.addView(name);
        form.addView(email);
        form.addView(mobile);
        error = new TextView(this);
        error.setId(R.id.error);
        error.setTextColor(Color.rgb(200, 0, 0));
        error.setVisibility(View.GONE);
        form.addView(error);
        TextView policy = new TextView(this);
        policy.setText(POLICY);
        policy.setTextSize(13);
        policy.setTextColor(Color.rgb(120, 120, 120));
        policy.setPadding(0, pad, 0, pad);
        form.addView(policy);
        // Fault A: small and faint, under the policy.
        Button reserve = new Button(this, null, android.R.attr.borderlessButtonStyle);
        reserve.setId(R.id.reserve);
        reserve.setText("Reserve");
        reserve.setAllCaps(false);
        reserve.setTextSize(11);
        reserve.setTextColor(Color.rgb(184, 184, 184));
        reserve.setOnClickListener(v -> reserve());
        form.addView(reserve, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        booked = new TextView(this);
        booked.setId(R.id.booked);
        booked.setText("You're booked. See you there.");
        booked.setTextSize(17);
        booked.setTextColor(Color.BLACK);
        booked.setVisibility(View.GONE);
        form.addView(booked);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(form);
        setContentView(scroll);
    }

    EditText field(int id, String hint, int type) {
        EditText e = new EditText(this);
        e.setId(id);
        e.setHint(hint);
        e.setInputType(type);
        e.setSingleLine(true);
        return e;
    }

    void reserve() {
        // Fault B: a mobile number with spaces is rejected, and every field is cleared with it.
        String m = mobile.getText().toString();
        if (m.contains(" ") || m.replaceAll("[^0-9]", "").length() < 10) {
            name.setText(""); email.setText(""); mobile.setText("");
            error.setText("Please enter a valid mobile number.");
            error.setVisibility(View.VISIBLE);
            return;
        }
        error.setVisibility(View.GONE);
        booked.setVisibility(View.VISIBLE);
    }
}
