module yep_sig_bfm_tb_top;
  import yep_sig_bfm_test_pkg::*;

  yep_vif vif ();
  yep_top yep (.vif(vif));

  yep_sig_vif #(.WIDTH(yep_sig_pkg::get_signal_w())) sig_vif_in ();
  yep_sig_vif #(.WIDTH(yep_sig_pkg::get_signal_w())) sig_vif_out();

  yep_sig_cnv #(.WIDTH(yep_unit_sig_pkg::get_signal_w(0)), .SOURCE(1'b1)) sig_cnv_in (
    .clk     (vif.clk_vifs[0].clk),
    .rst     (vif.rst_ref.rst),
    .yep_vif (vif.sig_vifs[0]),
    .sig_vif (sig_vif_in)
  );

  yep_sig_cnv #(.WIDTH(yep_unit_sig_pkg::get_signal_w(1))) sig_cnv_out (
    .clk     (vif.clk_vifs[0].clk),
    .rst     (vif.rst_ref.rst),
    .yep_vif (vif.sig_vifs[1]),
    .sig_vif (sig_vif_out)
  );

  yep_sig_txt_data_source #(
    .IDX      (0),
    .FILENAME ("fixtures/sig_0.txt")
  ) sig0_data_source (
    .source_vif (vif.sig_vifs[0].bfm)
  );

  yep_sig_bfm_counter dut (
    .clk      (vif.clk_vifs[0].clk),
    .rst      (vif.rst_ref.rst),
    .i_enable (sig_vif_in.tvalid),
    .i_value  (sig_vif_in.tsignal),
    .o_value  (sig_vif_out.tsignal)
  );

  assign sig_vif_out.mon_enable = 1'b1;
  assign sig_vif_in.mon_enable = vif.clk_vifs[0].clk;

endmodule : yep_sig_bfm_tb_top
