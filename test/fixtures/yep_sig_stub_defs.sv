// Structural test doubles, not the actual user project definitions.
interface yep_clk_vif; logic clk; endinterface
interface yep_rst_vif; logic rst; endinterface
interface yep_bfm_vif; logic ready; endinterface
interface yep_env_sig_vif;
  yep_bfm_vif bfm();
  logic physical;
endinterface
interface yep_vif;
  yep_clk_vif clk_vifs[0:0]();
  yep_rst_vif rst_ref();
  yep_env_sig_vif sig_vifs[0:1]();
endinterface
interface yep_sig_vif #(parameter WIDTH=1);
  logic tvalid;
  logic [WIDTH-1:0] tsignal;
  logic mon_enable;
endinterface
module yep_top(yep_vif vif); endmodule
module yep_sig_cnv #(parameter WIDTH=1,SOURCE=0)
  (input logic clk,rst, yep_env_sig_vif yep_vif, yep_sig_vif sig_vif);
endmodule
module yep_sig_txt_data_source #(parameter IDX=0,FILENAME="")
  (yep_bfm_vif source_vif);
endmodule
module yep_sig_bfm_counter(input logic clk,rst,i_enable,i_value,output logic o_value);
endmodule
